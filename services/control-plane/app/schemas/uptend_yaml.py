"""The versioned uptend.yaml schema (v1).

`adapter` uses the same vocabulary as `AdapterType`
(`windows-waitress-service` / `linux-docker` / `linux-systemd`) and the Agent's own reported
capabilities (`agent/cmd/uptend-agent/main.go:adaptersForOS`) — one naming
scheme throughout the system rather than a separate one just for this file.
"""

import re
import uuid
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, Field, field_validator, model_validator

UPTEND_YAML_VERSION = 1

AdapterName = Literal["windows-waitress-service", "linux-docker", "linux-systemd"]
SourceTypeName = Literal["folder", "git", "dockerfile", "image"]
IMMUTABLE_IMAGE_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._:/-]*@sha256:[a-fA-F0-9]{64}$")

# domain.hostname/cert_path/key_path flow unchanged into the Gateway
# Manager's Jinja template (autoescape=False) and get rendered directly
# into Nginx config text — a value containing `;`/`{`/`}`/`#`/a newline
# could inject arbitrary Nginx directives there. The Gateway Manager
# enforces this too (its own last line of defense), but uptend.yaml is
# where the value is first accepted, so reject it here as well.
_HOSTNAME_RE = re.compile(r"^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$")
# A Linux path (/etc/ssl/site.crt) or a Windows drive path written with forward
# slashes (C:/uptend-certs/site.crt); backslashes are converted below.
_UNIX_PATH_RE = re.compile(r"^([A-Za-z]:)?/[A-Za-z0-9_./-]+$")


# Python versions the Agent can install itself (an "Uptend-managed Python",
# see agent/internal/dispatcher/managed_python.go, which pins each build's
# checksum). Must match the Agent's list; the Agent's tests check it.
MANAGED_PYTHON_VERSIONS = ("3.9", "3.10", "3.11", "3.12", "3.13", "3.14", "3.15")
# Versions CPython no longer gives security fixes. Still offered, for old
# projects that cannot move yet; the dashboard marks them.
END_OF_LIFE_PYTHON_VERSIONS = ("3.9", "3.10")

# Node.js major versions the Agent can install itself (an "Uptend-managed
# Node.js", see agent/internal/dispatcher/managed_node.go, which pins each
# build's checksum). Must match the Agent's list; the Agent's tests check it.
MANAGED_NODE_VERSIONS = ("20", "22", "24", "26")
# Past their end of life (no security fixes). Still offered for projects
# that cannot move yet; the dashboard marks them.
END_OF_LIFE_NODE_VERSIONS = ("20",)

# .NET release channels the Agent can install itself (an "Uptend-managed
# .NET SDK", see agent/internal/dispatcher/managed_dotnet.go, which pins each
# build's checksum). Must match the Agent's list; the Agent's tests check it.
MANAGED_DOTNET_VERSIONS = ("8.0", "9.0", "10.0", "11.0")
# Past their end of support (no security fixes). Still offered for projects
# that cannot move yet; the dashboard marks them.
END_OF_LIFE_DOTNET_VERSIONS = ("8.0", "9.0")

# What a native application is: a Django project served by waitress
# (python), a Node.js server (node), files the Agent serves itself (static),
# built with Node.js first when the project has a package.json, or a .NET
# application (dotnet), such as ASP.NET Core, built with `dotnet publish` or
# deployed as published output.
RuntimeName = Literal["python", "node", "static", "dotnet"]
PYTHON_ONLY_FIELDS = ("wsgi_module", "settings_module")
DOTNET_FIELDS = ("dotnet_version", "project_file", "entry_assembly", "build_configuration")
# How a .NET application's instances run on Windows: as Windows services the
# Agent runs (service), or as IIS sites (iis), which also takes .NET
# Framework 4.x sites. See agent/internal/dispatcher/iis_hosting.go.
DotnetHosting = Literal["service", "iis"]
_DOTNET_CONFIGURATION_RE = re.compile(r"^[A-Za-z][A-Za-z0-9._-]{0,63}$")
# 10.0, 10, net10.0 (a target framework) and 10.0.405 (an SDK) all name 10.0.
_DOTNET_TFM_RE = re.compile(r"^(?:net|netcoreapp)?(\d+)(?:\.(\d+))?(?:\.\d+)?$")


# Git sources (see agent/internal/dispatcher/git_source.go, which applies the
# same rules): an https:// address (http:// only without an access token),
# never SSH and never credentials in the address — the token is stored
# encrypted on its own (app/services/git_source_service.py).
_GIT_REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/+-]*$")
_SCP_LIKE_GIT_RE = re.compile(r"^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:")
_SSH_HINT = (
    "SSH addresses are not supported: use the repository's https:// address, "
    "with an access token for a private repository"
)


def git_url_problem(url: str, *, has_token: bool = False) -> str | None:
    """Why `url` cannot be a Git source's address, or None."""
    url = url.strip()
    if _SCP_LIKE_GIT_RE.match(url):
        return _SSH_HINT
    not_an_address = f"{url!r} is not a repository address: use its https:// address"
    if "://" not in url:
        return not_an_address
    try:
        parts = urlsplit(url)
        parts.port  # noqa: B018 - raises on a malformed port
    except ValueError:
        return not_an_address
    scheme = parts.scheme.lower()
    if scheme in ("ssh", "git+ssh", "ssh+git"):
        return _SSH_HINT
    if scheme not in ("https", "http"):
        return f"a repository address must start with https:// (got {scheme}://)"
    if scheme == "http" and has_token:
        return "an access token is only sent over https://: use the repository's https:// address"
    if "@" in parts.netloc:
        return (
            "a repository address must not contain a username or password: "
            "save the access token in its own field"
        )
    if not parts.hostname:
        return not_an_address
    if parts.query or parts.fragment:
        return "a repository address must not contain '?' or '#'"
    return None


def git_origin(url: str) -> str:
    """scheme://host[:port] of a repository address, lower-cased: an access
    token belongs to this and is never sent anywhere else."""
    try:
        parts = urlsplit(url.strip())
        port = f":{parts.port}" if parts.port else ""
        return f"{parts.scheme.lower()}://{(parts.hostname or '').lower()}{port}"
    except ValueError:
        return ""


def valid_git_ref(ref: str) -> bool:
    """A branch, tag or commit name (the parts of git check-ref-format that
    matter here)."""
    if len(ref) > 255 or not _GIT_REF_RE.fullmatch(ref):
        return False
    if any(bad in ref for bad in ("..", "//", "/.")):
        return False
    return not ref.endswith(("/", ".", ".lock"))


def _relative_path(name: str, value):
    """A path inside the project, the same on Windows and Linux servers:
    forward slashes (backslashes are converted), no drive, no `..`."""
    if value is None:
        return None
    text = str(value).strip().strip("\"'").strip().replace("\\", "/")
    if text == "":
        return None
    parts = [part for part in text.split("/") if part not in ("", ".")]
    if text.startswith("/") or ":" in text or ".." in parts or any(c in text for c in "\0\r\n"):
        raise ValueError(
            f"{name} must be a path inside the project, relative to it "
            f"(for example dist), not {value!r}"
        )
    return "/".join(parts) or "."


class SourceConfig(BaseModel):
    type: SourceTypeName
    location: str = Field(min_length=1, max_length=2000)
    # git: a branch, a tag or a full commit hash; empty deploys the
    # repository's default branch.
    ref: str | None = Field(default=None, max_length=255)
    # git only: the username sent with the access token (GitHub, GitLab,
    # Azure DevOps and Gitea accept any; Bitbucket wants x-token-auth or the
    # account name). The token itself is never part of this config.
    username: str | None = Field(default=None, max_length=255)
    # git only: the project's folder inside the repository, for a
    # repository that holds more than one project.
    subdirectory: str | None = Field(default=None, max_length=500)

    @field_validator("ref", "username", mode="before")
    @classmethod
    def _blank_is_none(cls, value):
        if value is None:
            return None
        text = str(value).strip()
        return text or None

    @field_validator("subdirectory", mode="before")
    @classmethod
    def _subdirectory(cls, value):
        path = _relative_path("source.subdirectory", value)
        return None if path in (None, ".") else path

    @model_validator(mode="after")
    def _git_rules(self) -> "SourceConfig":
        if self.type != "git":
            if self.username is not None or self.subdirectory is not None:
                raise ValueError(
                    "source.username and source.subdirectory are only for a git source"
                )
            return self
        self.location = self.location.strip()
        problem = git_url_problem(self.location)
        if problem:
            raise ValueError(f"source.location: {problem}")
        if self.ref is not None and not valid_git_ref(self.ref):
            raise ValueError(f"source.ref {self.ref!r} is not a branch, tag or commit name")
        if self.username is not None and any(c in self.username for c in ":\0\r\n"):
            raise ValueError("source.username must not contain ':' or line breaks")
        return self


class WindowsAdapterConfig(BaseModel):
    runtime: RuntimeName = "python"

    # --- runtime: python (a Django project) ---
    # Exactly one of these names the Python the release's virtualenv is
    # built from: python_version asks the Agent for an Uptend-managed Python
    # of that version (downloaded once per server, isolated from the
    # server's own Python), python_executable points at an interpreter
    # already installed on the server.
    python_version: str | None = None
    python_executable: str | None = None
    requirements_file: str = "requirements.txt"
    manage_py: str = "manage.py"
    wsgi_module: str | None = None
    settings_module: str | None = None
    # Relative to the source root. Symlinked into per-application shared
    # storage on deploy (see docs/app-deployment.md) so they survive across
    # releases instead of being recreated empty each time.
    static_dir: str = "static"
    media_dir: str = "media"
    log_dir: str = "logs"
    # Extra directory/file basenames to exclude from the release snapshot,
    # beyond the Agent's built-in defaults (.git, venv, __pycache__, etc.).
    exclude: list[str] = Field(default_factory=list)

    # --- runtime: node / static ---
    # An Uptend-managed Node.js major version ("22"): required for node;
    # for static only when the project has a package.json to build.
    node_version: str | None = None
    # The package.json script that builds a release. Unset: "build" when
    # package.json has one; "": no build step.
    build_script: str | None = None
    # How a node instance starts: `npm run <start_script>` (through the
    # project's package manager), or `node <start_file> <start_args...>`.
    start_script: str | None = None
    start_file: str | None = None
    start_args: list[str] = Field(default_factory=list)
    # static: the folder holding index.html after the build (dist, build,
    # out, or . for plain files).
    output_dir: str | None = None
    # static: answer unknown paths with index.html, for a single-page app
    # that routes in the browser.
    spa_fallback: bool = False

    # --- runtime: dotnet ---
    # An Uptend-managed .NET channel ("10.0"). Unset: the one the project
    # targets (its TargetFramework), or that published output was built for.
    dotnet_version: str | None = None
    # The project to build (a .csproj/.fsproj/.vbproj, or its folder). Unset:
    # the one project in the source, or its one web project.
    project_file: str | None = None
    # Published output instead of source: the application's .dll (from
    # `dotnet publish`), run as it is with nothing built.
    entry_assembly: str | None = None
    # The configuration to publish. Unset: Release.
    build_configuration: str | None = None
    # service: each instance is a Windows service (or systemd unit) the Agent
    # runs. iis (Windows only): each instance is an IIS site.
    hosting: DotnetHosting = "service"
    # hosting iis: the published site folder to serve, such as a .NET
    # Framework site's (web.config with its assemblies in bin). Unset: what
    # project_file builds, entry_assembly's folder, or a .NET Framework site
    # at the top of the source.
    site_dir: str | None = None

    @field_validator(
        "python_executable", "requirements_file", "manage_py", "start_script", mode="before"
    )
    @classmethod
    def _strip_quotes(cls, value):
        # A path pasted with surrounding quotes ("C:\Program Files\...") is
        # not a valid path on Windows; the quotes are never part of it.
        return value.strip().strip("\"'").strip() if isinstance(value, str) else value

    @field_validator("python_version", mode="before")
    @classmethod
    def _python_version(cls, value):
        if value is None:
            return None
        if isinstance(value, float):
            # YAML reads an unquoted `python_version: 3.10` as the number 3.1.
            # Every offered version is a different number, so map it back.
            for version in MANAGED_PYTHON_VERSIONS:
                if float(version) == value:
                    return version
        text = str(value).strip().strip("\"'").strip()
        if text == "":
            return None
        if text not in MANAGED_PYTHON_VERSIONS:
            raise ValueError(
                f"Uptend-managed Python {text} is not offered; choose one of "
                f"{', '.join(MANAGED_PYTHON_VERSIONS)}, or set python_executable to a "
                "Python already installed on the server"
            )
        return text

    @field_validator("build_script", mode="before")
    @classmethod
    def _build_script(cls, value):
        # "" (no build) and unset (the "build" script if there is one) differ.
        return value.strip().strip("\"'").strip() if isinstance(value, str) else value

    @field_validator("start_file", "output_dir", mode="before")
    @classmethod
    def _paths_inside_the_project(cls, value, info):
        return _relative_path(info.field_name, value)

    @field_validator("node_version", mode="before")
    @classmethod
    def _node_version(cls, value):
        if value is None:
            return None
        if isinstance(value, float) and value.is_integer():
            value = int(value)  # YAML reads `node_version: 22.0` as a number
        text = str(value).strip().strip("\"'").strip().lstrip("vV")
        if text.endswith(".x"):
            text = text[:-2]
        if text == "":
            return None
        if text not in MANAGED_NODE_VERSIONS:
            raise ValueError(
                f"Uptend-managed Node.js {text} is not offered; choose one of "
                f"{', '.join(MANAGED_NODE_VERSIONS)}"
            )
        return text

    @field_validator("dotnet_version", mode="before")
    @classmethod
    def _dotnet_version(cls, value):
        if value is None:
            return None
        if isinstance(value, int | float) and not isinstance(value, bool):
            # YAML reads `dotnet_version: 10.0` as the number 10.0 and `8` as 8.
            value = f"{float(value):.1f}"
        text = str(value).strip().strip("\"'").strip().lower()
        if text == "":
            return None
        if text.endswith(".x"):
            text = text[:-2]
        match = _DOTNET_TFM_RE.match(text)
        if match:
            text = f"{match.group(1)}.{match.group(2) or 0}"
        if text not in MANAGED_DOTNET_VERSIONS:
            raise ValueError(
                f"Uptend-managed .NET {text} is not offered; choose one of "
                f"{', '.join(MANAGED_DOTNET_VERSIONS)}"
            )
        return text

    @field_validator("project_file", mode="before")
    @classmethod
    def _project_file(cls, value):
        path = _relative_path("project_file", value)
        if path == ".":
            return None
        # A folder may have a dot in its name (src/Shop.Web), so only the
        # usual mistakes are refused here; the Agent checks the rest.
        lower = (path or "").lower()
        if lower.endswith((".sln", ".slnx")):
            raise ValueError(
                "project_file must name the application's project (.csproj, .fsproj or "
                ".vbproj) or its folder, not a solution, which can hold several projects"
            )
        if lower.endswith(".dll"):
            raise ValueError(
                "project_file is a project to build; for published output, set entry_assembly "
                "to the application's .dll instead"
            )
        return path

    @field_validator("entry_assembly", mode="before")
    @classmethod
    def _entry_assembly(cls, value):
        path = _relative_path("entry_assembly", value)
        if path and not path.lower().endswith(".dll"):
            raise ValueError(
                "entry_assembly must be the application's .dll from dotnet publish "
                f"(for example publish/MyApp.dll), not {value!r}"
            )
        return None if path == "." else path

    @field_validator("site_dir", mode="before")
    @classmethod
    def _site_dir(cls, value):
        return _relative_path("site_dir", value)

    @field_validator("build_configuration", mode="before")
    @classmethod
    def _build_configuration(cls, value):
        if value is None:
            return None
        text = str(value).strip().strip("\"'").strip()
        if text == "":
            return None
        if not _DOTNET_CONFIGURATION_RE.match(text):
            raise ValueError(
                f"build_configuration {text!r} is not a configuration name (for example Release)"
            )
        return text

    @model_validator(mode="after")
    def _runtime_settings(self):
        if self.python_executable == "":
            self.python_executable = None
        if self.runtime == "python":
            return self._python_settings()
        if self.runtime == "dotnet":
            return self._dotnet_settings()
        return self._node_settings()

    def _drop_dotnet_settings(self):
        for name in DOTNET_FIELDS:
            setattr(self, name, None)
        self.hosting, self.site_dir = "service", None

    def _drop_node_settings(self):
        self.node_version = self.build_script = None
        self.start_script = self.start_file = self.output_dir = None
        self.start_args = []
        self.spa_fallback = False

    def _python_settings(self):
        missing = [name for name in PYTHON_ONLY_FIELDS if not getattr(self, name)]
        if missing:
            raise ValueError(
                f"a Python (Django) application needs {' and '.join(missing)}; "
                "for a Node.js application or a static site, set runtime: node or static; "
                "for a .NET application, runtime: dotnet"
            )
        self._drop_dotnet_settings()
        if self.python_version and self.python_executable:
            raise ValueError(
                "set python_version (an Uptend-managed Python) or python_executable "
                "(a Python already on the server), not both"
            )
        if not self.python_version and not self.python_executable:
            raise ValueError(
                'choose a Python: python_version (an Uptend-managed Python, e.g. "3.12") '
                "or python_executable (the path of a Python already on the server)"
            )
        return self

    def _drop_python_settings(self):
        # The Python settings mean nothing to another runtime's release;
        # dropped so the saved configuration shows only what is used.
        self.python_version = self.python_executable = None
        self.wsgi_module = self.settings_module = None
        # static_dir is collectstatic's folder, which these releases do not
        # have. media_dir is shared storage kept across releases: only when
        # asked for, since a project may have a real folder of that name.
        self.static_dir = ""
        if "media_dir" not in self.model_fields_set:
            self.media_dir = ""

    def _dotnet_settings(self):
        self._drop_python_settings()
        self._drop_node_settings()
        if self.project_file and self.entry_assembly:
            raise ValueError(
                "set project_file (a project to build) or entry_assembly (published "
                "output to run), not both"
            )
        if self.site_dir and self.hosting != "iis":
            raise ValueError(
                "site_dir is the published site IIS serves; set hosting: iis to use it"
            )
        if self.site_dir and (self.project_file or self.entry_assembly):
            raise ValueError(
                "set site_dir (a published site folder) or project_file / entry_assembly, "
                "not both"
            )
        if self.entry_assembly or self.site_dir:
            # Published output is run as it is: there is nothing to build.
            self.build_configuration = None
        return self

    def _node_settings(self):
        self._drop_python_settings()
        self._drop_dotnet_settings()
        if self.runtime == "node":
            self.start_script = self.start_script or None
            if not self.node_version:
                raise ValueError(
                    'choose a Node.js version: node_version (an Uptend-managed Node.js, e.g. "22")'
                )
            if bool(self.start_script) == bool(self.start_file):
                raise ValueError(
                    'set start_script (a package.json script, e.g. "start") or start_file '
                    "(a file node runs, e.g. dist/server.js), exactly one"
                )
            self.output_dir, self.spa_fallback = None, False
        else:
            if not self.output_dir:
                raise ValueError(
                    "set output_dir: the folder that holds index.html after the build "
                    "(for example dist, or . for plain files)"
                )
            self.start_script = self.start_file = None
            self.start_args = []
        return self

    @field_validator("wsgi_module", mode="before")
    @classmethod
    def _wsgi_module_without_callable(cls, value):
        # "pkg.wsgi:application" is how WSGI servers spell it, but this field
        # names the module only; Uptend appends ":application" itself.
        if isinstance(value, str):
            return value.strip().strip("\"'").split(":", 1)[0].strip()
        return value


class LinuxSystemdAdapterConfig(WindowsAdapterConfig):
    """Native Linux adapter: the app runs from a source folder/Git checkout
    as a systemd service — the same shape and pipeline as the Windows
    adapter, without Docker. A Django project runs in its own virtualenv
    (waitress serving the WSGI app), built from an Uptend-managed Python
    (`python_version`) or from an interpreter already on the server
    (`python_executable`, e.g. /usr/bin/python3); a Node.js project or
    static site runs on an Uptend-managed Node.js or the Agent itself, and a
    .NET application on an Uptend-managed .NET.
    """


class LinuxAdapterConfig(BaseModel):
    internal_port: int = Field(ge=1, le=65535)
    # Literal, non-secret environment variables to set in the container.
    # Secret values (from `secrets:` below) are injected by the Control
    # Plane at start_instance time and are never written into this config.
    env: dict[str, str] = Field(default_factory=dict)
    # docker's `--cpus` (fractional CPUs) and `-m`/`--memory` (MiB) limits.
    # Both optional: omitted means "no limit", not "use the host default".
    cpu_limit: float | None = Field(default=None, gt=0)
    memory_limit_mb: int | None = Field(default=None, ge=16)


class HealthConfig(BaseModel):
    path: str = Field(min_length=1, max_length=500)
    interval_seconds: int = Field(default=10, ge=1, le=3600)
    timeout_seconds: int = Field(default=5, ge=1, le=300)
    healthy_threshold: int = Field(default=2, ge=1, le=100)
    unhealthy_threshold: int = Field(default=3, ge=1, le=100)

    @model_validator(mode="after")
    def _path_is_absolute(self) -> "HealthConfig":
        if not self.path.startswith("/"):
            raise ValueError("health.path must start with '/'")
        return self


class RecoveryConfig(BaseModel):
    """What the platform does on its own when an instance stops being healthy,
    in order: restart it, then replace it on a new port.
    See docs/self-healing.md.
    """

    max_restart_attempts: int = Field(default=3, ge=0, le=10)
    restart_cooldown_seconds: int = Field(default=30, ge=0, le=3600)
    replace_failed_instances: bool = True


class PortRangeConfig(BaseModel):
    start: int = Field(ge=1, le=65535)
    end: int = Field(ge=1, le=65535)

    @model_validator(mode="after")
    def _range_is_sane(self) -> "PortRangeConfig":
        if self.end < self.start:
            raise ValueError("ports.end must be >= ports.start")
        return self


class DomainConfig(BaseModel):
    hostname: str = Field(min_length=1, max_length=255, pattern=_HOSTNAME_RE.pattern)
    cert_path: str | None = Field(default=None, max_length=1000, pattern=_UNIX_PATH_RE.pattern)
    key_path: str | None = Field(default=None, max_length=1000, pattern=_UNIX_PATH_RE.pattern)

    @field_validator("cert_path", "key_path", mode="before")
    @classmethod
    def _forward_slashes(cls, value):
        return value.replace("\\", "/") if isinstance(value, str) else value

    @model_validator(mode="after")
    def _no_traversal(self) -> "DomainConfig":
        for value in (self.cert_path, self.key_path):
            if value is not None and ".." in value.split("/"):
                raise ValueError("cert_path/key_path must not contain '..' segments")
        return self


class ReplicaConfig(BaseModel):
    """Bounds on the live scaling target (`Application.desired_replicas`),
    which the administrator changes independently via
    `POST /applications/{id}/scale` — see app/services/scale_service.py.
    """

    min: int = Field(default=1, ge=1)
    max: int = Field(default=1, ge=1)

    @model_validator(mode="after")
    def _range_is_sane(self) -> "ReplicaConfig":
        if self.max < self.min:
            raise ValueError("replicas.max must be >= replicas.min")
        return self


class UptendYamlV1(BaseModel):
    version: Literal[1] = 1
    name: str = Field(min_length=1, max_length=255)
    adapter: AdapterName
    server_id: uuid.UUID | None = None
    server_ids: list[uuid.UUID] = Field(default_factory=list)
    source: SourceConfig
    windows: WindowsAdapterConfig | None = None
    linux: LinuxAdapterConfig | None = None
    linux_systemd: LinuxSystemdAdapterConfig | None = None
    health: HealthConfig
    recovery: RecoveryConfig = Field(default_factory=RecoveryConfig)
    ports: PortRangeConfig
    replicas: ReplicaConfig = Field(default_factory=ReplicaConfig)
    domain: DomainConfig | None = None
    # Secret KEY NAMES this application needs at runtime — never values.
    # Validated for existence only; see app/domain/app_validation.py.
    secrets: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def _target_servers(self) -> "UptendYamlV1":
        # server_id remains the first target for old descriptors and API
        # clients. New descriptors may select several servers.
        if self.server_ids:
            if len(self.server_ids) != len(set(self.server_ids)):
                raise ValueError("server_ids must not contain duplicates")
            if self.server_id is not None and self.server_id != self.server_ids[0]:
                raise ValueError("server_id must match the first entry in server_ids")
            self.server_id = self.server_ids[0]
        elif self.server_id is not None:
            self.server_ids = [self.server_id]
        return self

    @model_validator(mode="after")
    def _replicas_fit_in_the_port_range(self) -> "UptendYamlV1":
        port_count = (self.ports.end - self.ports.start + 1) * max(len(self.server_ids), 1)
        if self.replicas.max > port_count:
            raise ValueError(
                f"replicas.max ({self.replicas.max}) cannot exceed the number of ports in "
                f"the configured range ({port_count})"
            )
        return self

    @model_validator(mode="after")
    def _adapter_matches_source_and_section(self) -> "UptendYamlV1":
        if self.adapter == "windows-waitress-service":
            if self.windows is None:
                raise ValueError("adapter windows-waitress-service requires a `windows:` section")
            if self.source.type not in ("folder", "git"):
                raise ValueError(
                    "adapter windows-waitress-service requires source.type 'folder' or 'git'"
                )
        elif self.adapter == "linux-systemd":
            if self.linux_systemd is None:
                raise ValueError("adapter linux-systemd requires a `linux_systemd:` section")
            if self.linux_systemd.hosting == "iis":
                raise ValueError(
                    "hosting: iis runs instances under IIS, which needs a Windows server "
                    "(adapter windows-waitress-service); on Linux, use hosting: service"
                )
            if self.source.type not in ("folder", "git"):
                raise ValueError("adapter linux-systemd requires source.type 'folder' or 'git'")
        elif self.adapter == "linux-docker":
            if self.linux is None:
                raise ValueError("adapter linux-docker requires a `linux:` section")
            if self.source.type not in ("dockerfile", "image"):
                raise ValueError(
                    "adapter linux-docker requires source.type 'dockerfile' or 'image'"
                )
            if self.source.type == "image" and self.source.ref:
                raise ValueError("source.ref is not meaningful when source.type is 'image'")
            if self.source.type == "image" and not IMMUTABLE_IMAGE_RE.fullmatch(
                self.source.location
            ):
                raise ValueError(
                    "source.location must be an immutable image reference with a sha256 digest"
                )
        return self
