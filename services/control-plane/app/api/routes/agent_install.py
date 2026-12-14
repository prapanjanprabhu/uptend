"""One-command Agent installation.

A server's enrollment token authorizes three unauthenticated GETs, so the
whole install is a single pasted command on the target machine:

    Windows:  irm "<control-plane>/install/agent.ps1?token=T" | iex
    Linux:    curl -fsSL "<control-plane>/install/agent.sh?token=T" | sudo sh

The script downloads the Agent binary from this Control Plane (verified
against a SHA-256 the script carries), enrolls with the token, and installs +
starts the native service. The token is only *checked* here, never consumed
— enrollment (POST /agents/enroll) consumes it. See docs/agent-install.md.
"""

import hashlib
import re
from datetime import UTC, datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import FileResponse, PlainTextResponse
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import hash_token
from app.db.models.enums import ServerOS
from app.db.session import get_db
from app.repositories.enrollment_token_repository import EnrollmentTokenRepository
from app.repositories.server_repository import ServerRepository

router = APIRouter(prefix="/install", tags=["agent-install"])

_BINARIES = {
    "windows": "uptend-agent-windows-amd64.exe",
    "linux": "uptend-agent-linux-amd64",
}
_SAFE_BASE_URL = re.compile(r"^https?://[A-Za-z0-9.\-]+(:\d{1,5})?$")
# In a source checkout the agent binaries live in <repo>/agent/bin. Inside the
# container image the app sits too shallow for that, so there is no repo
# directory and only settings.agent_binary_dir applies.
_PARENTS = Path(__file__).resolve().parents
_REPO_DIST = _PARENTS[5] / "agent" / "bin" if len(_PARENTS) > 5 else None


def _binary_path(os_name: str) -> Path | None:
    candidates = []
    if settings.agent_binary_dir:
        candidates.append(Path(settings.agent_binary_dir))
    if _REPO_DIST is not None:
        candidates.append(_REPO_DIST)
    for directory in candidates:
        path = directory / _BINARIES[os_name]
        if path.is_file():
            return path
    return None


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _require_usable_token(db: Session, raw_token: str, os_name: str):
    token = EnrollmentTokenRepository(db).get_by_token_hash(hash_token(raw_token))
    invalid = HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        detail="invalid, expired, already-used, or revoked enrollment token",
    )
    if (
        token is None
        or token.revoked_at is not None
        or token.used_at is not None
        or token.expires_at < datetime.now(UTC)
    ):
        raise invalid
    server = ServerRepository(db).get(token.server_id)
    if server is None:
        raise invalid
    if server.os != ServerOS(os_name):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"this token belongs to a {server.os.value} server, not {os_name}",
        )
    return token


def _base_url(request: Request) -> str:
    # The address the *target machine* used to reach us is by definition one
    # it can reach again for the binary download and enrollment.
    base = str(request.base_url).rstrip("/")
    if not _SAFE_BASE_URL.match(base):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="unsupported Host header")
    return base


def _binary_info(os_name: str) -> str:
    path = _binary_path(os_name)
    if path is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="the Agent binary is not available on this Control Plane "
            "(set AGENT_BINARY_DIR or build agent/bin)",
        )
    return _sha256(path)


POWERSHELL_TEMPLATE = r"""$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$cp = '{base}'
$token = '{token}'
$sha = '{sha}'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {{
  throw 'Run this in an elevated PowerShell (Run as administrator).'
}}

$dir = Join-Path $env:ProgramFiles 'Uptend Agent'
$exe = Join-Path $dir 'uptend-agent.exe'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

# Download and check the new Agent before touching the running one, so a
# failed download never leaves this server without its Agent.
Write-Host 'Downloading the Uptend Agent...'
$tmp = "$exe.download"
Invoke-WebRequest -UseBasicParsing -Uri "$cp/install/agent-binary/windows?token=$token" -OutFile $tmp
if ((Get-FileHash $tmp -Algorithm SHA256).Hash.ToLower() -ne $sha) {{
  Remove-Item $tmp -Force
  throw 'Downloaded Agent failed its checksum - aborting.'
}}

$existing = Get-Service UptendAgent -ErrorAction SilentlyContinue
if ($existing) {{
  Write-Host 'Stopping the existing Uptend Agent...'
  Stop-Service UptendAgent -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
}}

# Every application this Agent runs is a service of this same file
# (instance-host), so while one runs Windows will not overwrite or delete
# it - but it may be renamed. Move it aside: each application switches to
# the new file the next time its service starts. Old copies no longer in
# use are removed.
try {{
  if (Test-Path $exe) {{
    Get-ChildItem $dir -Filter 'uptend-agent.exe.old-*' | Remove-Item -Force -ErrorAction SilentlyContinue
    Rename-Item $exe ('uptend-agent.exe.old-' + (Get-Date -Format 'yyyyMMddHHmmss'))
  }}
  Move-Item $tmp $exe
}} catch {{
  if ($existing) {{ Start-Service UptendAgent -ErrorAction SilentlyContinue }}
  throw
}}

Write-Host 'Enrolling with the Control Plane...'
& $exe enroll --control-plane $cp --token $token
if ($LASTEXITCODE -ne 0) {{ throw 'Enrollment failed.' }}

# Always (re)register the service so it points at THIS executable - an older
# install may have registered it against a different, possibly moved, file.
if (Get-Service UptendAgent -ErrorAction SilentlyContinue) {{
  & $exe service uninstall | Out-Null
  Start-Sleep -Seconds 1
}}
& $exe service install
if ($LASTEXITCODE -ne 0) {{ throw 'Service install failed.' }}
& $exe service start
Write-Host 'Uptend Agent installed and running. This server will show as connected in the dashboard.'
"""  # noqa: E501

SHELL_TEMPLATE = r"""#!/bin/sh
set -eu
CP='{base}'
TOKEN='{token}'
SHA='{sha}'
BIN=/usr/local/bin/uptend-agent

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root:  curl -fsSL ... | sudo sh" >&2
  exit 1
fi
command -v systemctl >/dev/null 2>&1 || {{ echo "systemd is required." >&2; exit 1; }}

# Download and check the new Agent before touching the running one, so a
# failed download never leaves this server without its Agent.
echo "Downloading the Uptend Agent..."
TMP="$BIN.download"
if command -v curl >/dev/null 2>&1; then
  curl -fsSL -o "$TMP" "$CP/install/agent-binary/linux?token=$TOKEN"
else
  wget -q -O "$TMP" "$CP/install/agent-binary/linux?token=$TOKEN"
fi
GOT=$(sha256sum "$TMP" | cut -d' ' -f1)
if [ "$GOT" != "$SHA" ]; then
  rm -f "$TMP"
  echo "Downloaded Agent failed its checksum - aborting." >&2
  exit 1
fi
chmod 755 "$TMP"

if systemctl list-unit-files uptend-agent.service >/dev/null 2>&1; then
  systemctl stop uptend-agent 2>/dev/null || true
fi
# A rename: running applications keep the file they started with.
mv -f "$TMP" "$BIN"

echo "Enrolling with the Control Plane..."
"$BIN" enroll --control-plane "$CP" --token "$TOKEN"
"$BIN" service install
echo "Uptend Agent installed and running. This server will show as connected in the dashboard."
"""  # noqa: E501


@router.get("/agent.ps1", response_class=PlainTextResponse)
def powershell_script(request: Request, token: str, db: Session = Depends(get_db)) -> str:
    _require_usable_token(db, token, "windows")
    return POWERSHELL_TEMPLATE.format(
        base=_base_url(request), token=token, sha=_binary_info("windows")
    )


@router.get("/agent.sh", response_class=PlainTextResponse)
def shell_script(request: Request, token: str, db: Session = Depends(get_db)) -> str:
    _require_usable_token(db, token, "linux")
    return SHELL_TEMPLATE.format(base=_base_url(request), token=token, sha=_binary_info("linux"))


@router.get("/agent-binary/{os_name}")
def agent_binary(os_name: str, token: str, db: Session = Depends(get_db)) -> FileResponse:
    if os_name not in _BINARIES:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="unknown platform")
    _require_usable_token(db, token, os_name)
    path = _binary_path(os_name)
    if path is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="agent binary missing")
    return FileResponse(path, media_type="application/octet-stream", filename=_BINARIES[os_name])
