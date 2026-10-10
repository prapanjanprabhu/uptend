#!/usr/bin/env python3
"""A stand-in Agent for the full browser test suite.

It enrols with a real Control Plane, keeps a real WebSocket open and answers
every command type the Control Plane sends, like the Go agent would:

* deploy_release / start_instance / stop_instance / restart_instance succeed with
  realistic step lists, and start_instance really opens a TCP listener that
  answers HTTP 200 on the instance port, so the Control Plane's own health
  checker sees a genuinely healthy (or, after stop, unreachable) instance;
* analyze_app reads the real folder on this machine (manage.py, settings, .env);
* validate_app fails a check when the source path contains "BADPATH";
* collect_logs returns a few log lines.

Usage: e2e_agent.py --api http://localhost:8021 --token <enrollment token> [--os windows]
Prints one JSON line {"credential": "..."} on stdout once enrolled, then runs
until killed. FAIL_PORTS=9101,9102 makes start_instance on those ports fail.
"""

import argparse
import asyncio
import json
import os
import re
import sys
import urllib.request
import uuid
from datetime import UTC, datetime
from pathlib import Path

import websockets

PV = "1.0"
LISTENERS: dict[int, asyncio.AbstractServer] = {}
POISONED: set[int] = set()  # ports whose process "cannot be started" until healed
FAIL_PORTS = {int(p) for p in os.environ.get("FAIL_PORTS", "").split(",") if p.strip()}


def envelope(kind: str, payload: dict) -> str:
    return json.dumps(
        {
            "protocol_version": PV,
            "message_id": str(uuid.uuid4()),
            "type": kind,
            "timestamp": datetime.now(UTC).isoformat(),
            "payload": payload,
        }
    )


def enroll(api: str, token: str) -> dict:
    req = urllib.request.Request(
        f"{api}/agents/enroll",
        data=json.dumps({"token": token}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read())


async def _http(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        await reader.readuntil(b"\r\n\r\n")
    except Exception:
        pass
    body = b'{"status":"ok"}'
    writer.write(
        b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n"
        + f"Content-Length: {len(body)}\r\n\r\n".encode()
        + body
    )
    await writer.drain()
    writer.close()


async def open_port(port: int) -> None:
    if port in LISTENERS:
        return
    LISTENERS[port] = await asyncio.start_server(_http, "0.0.0.0", port)


async def close_port(port: int) -> None:
    server = LISTENERS.pop(port, None)
    if server is not None:
        server.close()
        await server.wait_closed()


def port_of(service_name: str) -> int | None:
    match = re.search(r"-(\d+)$", service_name or "")
    return int(match.group(1)) if match else None


def step(name: str, message: str, status: str = "succeeded") -> dict:
    return {"name": name, "status": status, "message": message}


def analyze(path: str, read_env_keys: list[str] | None) -> dict:
    root = Path(path)
    if not root.is_dir():
        raise RuntimeError(f"{path} is not a folder on this server")
    dotenv: dict[str, str] = {}
    env_file = root / ".env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8", errors="replace").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                key, _, value = line.partition("=")
                dotenv[key.strip()] = value.strip().strip("'\"")
    if read_env_keys:
        return {"values": {k: dotenv[k] for k in read_env_keys if k in dotenv}}
    manage = root / "manage.py"
    settings_module = ""
    if manage.is_file():
        found = re.search(r"DJANGO_SETTINGS_MODULE['\"],\s*['\"]([\w.]+)", manage.read_text())
        settings_module = found.group(1) if found else ""
    pkg = settings_module.split(".")[0] if settings_module else ""

    def field(value: str, status: str = "detected", note: str = "") -> dict:
        out = {"value": value, "status": status}
        if note:
            out["note"] = note
        return out

    fields = {
        "manage_py": field("manage.py") if manage.is_file() else field("manage.py", "missing", "no manage.py found"),
        "settings_module": field(settings_module) if settings_module else field("", "missing", "not found"),
        "wsgi_module": field(f"{pkg}.wsgi") if pkg else field("", "missing", "no wsgi.py"),
        "requirements_file": field("requirements.txt") if (root / "requirements.txt").is_file() else field("requirements.txt", "missing", "no requirements file"),
        "static_dir": field("static", "guess", "default"),
        "media_dir": field("media", "guess", "default"),
        "log_dir": field("logs", "guess", "default"),
        "python_executable": field(sys.executable, "guess", "first interpreter on this server"),
    }
    env_vars = [
        {
            "name": key,
            "required": True,
            "has_default": False,
            "secret_like": bool(re.search(r"SECRET|PASSWORD|KEY|TOKEN", key, re.I)),
            "generatable": key.endswith("SECRET_KEY"),
            "in_dotenv": True,
            "in_example": False,
        }
        for key in dotenv
    ]
    return {
        "path": str(root),
        "project_dir": str(root),
        "nested": False,
        "fields": fields,
        "env_vars": env_vars,
        "python_candidates": [{"path": sys.executable, "version": "3.12.0"}],
        "python_hint": "",
        "has_dotenv": bool(dotenv),
        "warnings": [],
    }


async def handle(command: dict) -> dict:
    kind = command["type"]
    payload = command.get("payload") or {}
    if kind == "deploy_release":
        slug = payload.get("app_slug", "app")
        version = payload.get("release_version", "1")
        release_dir = f"C:\\ProgramData\\Healer\\apps\\{slug}\\releases\\{version}"
        return {
            "ok": True,
            "release_dir": release_dir,
            "venv_python": release_dir + "\\.venv\\Scripts\\python.exe",
            "steps": [
                step("snapshot_source", "copied project into the release folder"),
                step("create_venv", "created virtual environment"),
                step("pip_install", "installed requirements"),
                step("django_check", "manage.py check passed"),
                step("migrate", "no pending migrations"),
                step("collectstatic", "collected static files"),
            ],
        }
    if kind == "start_instance":
        port = payload.get("port")
        if port in FAIL_PORTS or port in POISONED:
            return {"ok": False, "steps": [step("start_service", f"port {port} could not be started", "failed")]}
        await open_port(int(port))
        return {"ok": True, "steps": [step("register_service", "registered service"), step("start_service", f"listening on {port}"), step("wait_ready", "answered on its port")]}
    if kind in ("stop_instance", "restart_instance"):
        port = port_of(payload.get("service_name", ""))
        if port is not None:
            await close_port(port)
            if kind == "restart_instance":
                if port in POISONED:
                    return {"ok": False, "steps": [step(kind, f"could not restart on port {port}", "failed")]}
                await open_port(port)
        return {"ok": True, "steps": [step(kind, "done")]}
    if kind == "validate_app":
        location = (payload.get("source") or {}).get("location", "")
        if "BADPATH" in location:
            return {"checks": [{"name": "source", "passed": False, "severity": "error", "message": f"{location} does not exist on this server"}]}
        return {"checks": [{"name": "source", "passed": True, "severity": "error", "message": "ok"}]}
    if kind == "analyze_app":
        return analyze(payload.get("path", ""), payload.get("read_env_keys"))
    if kind == "collect_logs":
        stream = payload.get("stream", "stdout")
        lines = [f"[{stream}] 2026-10-10 10:00:0{i} request served in {10 + i} ms" for i in range(5)]
        return {"lines": lines, "size": 400, "end_offset": 400, "truncated": False, "not_found": False}
    if kind == "inspect_host":
        return {"ok": True, "hostname": "e2e-host", "os": "windows"}
    return {"ok": True, "type": kind}


async def control_loop() -> None:
    """Lets a test crash or revive an instance from outside, like a real process dying:
    create <E2E_CONTROL_DIR>/close-<port> (listener disappears) or open-<port>."""
    directory = os.environ.get("E2E_CONTROL_DIR")
    if not directory:
        return
    folder = Path(directory)
    folder.mkdir(parents=True, exist_ok=True)
    while True:
        for item in list(folder.iterdir()):
            action, _, port = item.name.partition("-")
            if port.isdigit() and action in ("close", "open", "poison", "heal"):
                if action == "poison":
                    POISONED.add(int(port))
                    await close_port(int(port))
                elif action == "heal":
                    POISONED.discard(int(port))
                else:
                    await (close_port if action == "close" else open_port)(int(port))
                item.unlink(missing_ok=True)
        await asyncio.sleep(0.4)


async def run(api: str, credential: str, os_name: str, interval: float) -> None:
    url = api.replace("http", "ws", 1) + "/ws/agent"
    async with websockets.connect(url, additional_headers={"Authorization": f"Bearer {credential}"}) as ws:
        await ws.send(envelope("agent.hello", {"agent_version": "0.1.0-e2e", "os": os_name, "arch": "amd64", "adapters": ["windows-waitress-service" if os_name == "windows" else "linux-systemd"]}))

        async def beat() -> None:
            while True:
                await ws.send(envelope("agent.heartbeat", {"cpu_percent": 12.0, "memory_percent": 41.0, "disk_percent": 63.0, "instances": []}))
                await asyncio.sleep(interval)

        task = asyncio.create_task(beat())
        control = asyncio.create_task(control_loop())
        try:
            async for raw in ws:
                message = json.loads(raw)
                if message["type"] != "control.command":
                    continue
                command = message["payload"]
                now = lambda: datetime.now(UTC).isoformat()  # noqa: E731
                for status in ("acknowledged", "running"):
                    await ws.send(envelope("agent.command_event", {"command_id": command["command_id"], "status": status, "occurred_at": now()}))
                try:
                    result = await handle(command)
                    event = {"status": "succeeded", "result": result}
                except Exception as exc:  # noqa: BLE001
                    event = {"status": "failed", "error": str(exc)}
                await ws.send(envelope("agent.command_event", {"command_id": command["command_id"], "occurred_at": now(), **event}))
        finally:
            task.cancel()
            control.cancel()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--api", required=True)
    parser.add_argument("--token")
    parser.add_argument("--credential")
    parser.add_argument("--os", default="windows")
    parser.add_argument("--interval", type=float, default=5.0)
    args = parser.parse_args()
    credential = args.credential
    if not credential:
        credential = enroll(args.api, args.token)["credential"]
    print(json.dumps({"credential": credential}), flush=True)
    asyncio.run(run(args.api, credential, args.os, args.interval))


if __name__ == "__main__":
    main()
