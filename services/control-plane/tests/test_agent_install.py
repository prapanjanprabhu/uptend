"""One-command Agent install: token-authorized script + binary endpoints."""

import pytest

from app.api.routes import agent_install
from app.api.routes import servers as servers_routes
from app.db.models.enums import ServerOS
from app.services import agent_service, server_service
from tests.factories import make_server
from tests.support.auth import login_as


@pytest.fixture
def agent_dir(tmp_path, monkeypatch):
    (tmp_path / "uptend-agent-windows-amd64.exe").write_bytes(b"win-binary")
    (tmp_path / "uptend-agent-linux-amd64").write_bytes(b"linux-binary")
    monkeypatch.setattr(agent_install.settings, "agent_binary_dir", str(tmp_path))
    return tmp_path


def _token(db_session, os_):
    server = make_server(db_session, os=os_)
    raw, _row = server_service.issue_enrollment_token(db_session, server)
    db_session.commit()
    return raw


def test_powershell_script_embeds_token_checksum_and_url(client, db_session, agent_dir):
    token = _token(db_session, ServerOS.WINDOWS)
    response = client.get(f"/install/agent.ps1?token={token}")
    assert response.status_code == 200
    assert f"$token = '{token}'" in response.text
    assert "$cp = 'http://testserver'" in response.text
    assert agent_install._sha256(agent_dir / "uptend-agent-windows-amd64.exe") in response.text


def test_powershell_script_upgrades_an_agent_whose_file_is_in_use(client, db_session, agent_dir):
    # Re-running the command is how an Agent is updated. The applications it
    # runs are services of the same file, so Windows refuses to overwrite it:
    # the old file is renamed aside, and only after the new one downloaded
    # and passed its checksum is the running Agent stopped.
    script = client.get(f"/install/agent.ps1?token={_token(db_session, ServerOS.WINDOWS)}").text
    download = script.index("Invoke-WebRequest")
    checksum = script.index("failed its checksum")
    stop = script.index("Stop-Service UptendAgent")
    rename = script.index("Rename-Item $exe")
    move = script.index("Move-Item $tmp $exe")
    assert download < checksum < stop < rename < move
    assert "Move-Item $tmp $exe -Force" not in script
    assert "Start-Service UptendAgent" in script[move:]  # put the old Agent back on failure


def test_shell_script_downloads_before_stopping_the_running_agent(client, db_session, agent_dir):
    script = client.get(f"/install/agent.sh?token={_token(db_session, ServerOS.LINUX)}").text
    assert script.index("failed its checksum") < script.index("systemctl stop uptend-agent")


def test_shell_script_for_linux_server(client, db_session, agent_dir):
    token = _token(db_session, ServerOS.LINUX)
    response = client.get(f"/install/agent.sh?token={token}")
    assert response.status_code == 200
    assert response.text.startswith("#!/bin/sh")
    assert f"TOKEN='{token}'" in response.text


def test_binary_download_requires_a_usable_token(client, db_session, agent_dir):
    token = _token(db_session, ServerOS.LINUX)
    ok = client.get(f"/install/agent-binary/linux?token={token}")
    assert ok.status_code == 200
    assert ok.content == b"linux-binary"
    assert client.get("/install/agent-binary/linux?token=nope").status_code == 401


def test_used_token_is_rejected(client, db_session, agent_dir):
    token = _token(db_session, ServerOS.LINUX)
    agent_service.enroll_agent(db_session, token)
    db_session.commit()
    assert client.get(f"/install/agent.sh?token={token}").status_code == 401


def test_token_for_the_other_os_is_rejected(client, db_session, agent_dir):
    token = _token(db_session, ServerOS.LINUX)
    assert client.get(f"/install/agent.ps1?token={token}").status_code == 409


def test_missing_binary_is_a_clear_503(client, db_session, tmp_path, monkeypatch):
    monkeypatch.setattr(agent_install.settings, "agent_binary_dir", str(tmp_path))
    monkeypatch.setattr(agent_install, "_REPO_DIST", tmp_path / "none")
    token = _token(db_session, ServerOS.LINUX)
    assert client.get(f"/install/agent.sh?token={token}").status_code == 503


def test_enroll_replaces_a_localhost_ws_url_with_the_address_the_agent_used(
    client, db_session, monkeypatch
):
    monkeypatch.setattr(
        "app.api.routes.agents.settings.agent_ws_public_url", "ws://localhost:18081/ws/agent"
    )
    token = _token(db_session, ServerOS.LINUX)
    response = client.post(
        "/agents/enroll", json={"token": token}, headers={"host": "10.1.2.3:18081"}
    )
    assert response.status_code == 200
    assert response.json()["control_plane_ws_url"] == "ws://10.1.2.3:18081/ws/agent"


def test_enroll_keeps_a_non_local_configured_ws_url(client, db_session, monkeypatch):
    monkeypatch.setattr(
        "app.api.routes.agents.settings.agent_ws_public_url", "wss://cp.example.com/ws/agent"
    )
    token = _token(db_session, ServerOS.LINUX)
    response = client.post("/agents/enroll", json={"token": token})
    assert response.json()["control_plane_ws_url"] == "wss://cp.example.com/ws/agent"


def test_control_plane_address_is_unknown_inside_a_container(client, db_session, monkeypatch):
    # The address a container finds is its own (172.19.0.3 under Docker
    # Compose): no server can reach it, so the dashboard must keep localhost.
    monkeypatch.setattr(servers_routes, "_in_container", lambda: True)
    login_as(client, db_session, role="Viewer", username="cp-address-container")
    response = client.get("/servers/control-plane-address")
    assert response.status_code == 200
    assert response.json() == {"host": None}


def test_control_plane_address_is_this_machines_lan_address(client, db_session, monkeypatch):
    class FakeSocket:
        def __init__(self, *_args):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_exc):
            return False

        def connect(self, _address):
            pass

        def getsockname(self):
            return ("192.168.29.17", 50000)

    monkeypatch.setattr(servers_routes, "_in_container", lambda: False)
    monkeypatch.setattr(servers_routes.socket, "socket", FakeSocket)
    login_as(client, db_session, role="Viewer", username="cp-address-native")
    assert client.get("/servers/control-plane-address").json() == {"host": "192.168.29.17"}
