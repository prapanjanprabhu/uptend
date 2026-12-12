"""One-command Agent install: token-authorized script + binary endpoints."""

import pytest

from app.api.routes import agent_install
from app.db.models.enums import ServerOS
from app.services import agent_service, server_service
from tests.factories import make_server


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
