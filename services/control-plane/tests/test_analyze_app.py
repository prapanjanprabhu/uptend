"""Folder analysis, secret generation and .env import (agent mocked)."""

import types

from app.db.models.enums import AgentStatus, ServerOS
from app.schemas.healer_yaml import HealerYamlV1
from app.services import analyze_service, application_service, secret_service
from tests.factories import make_agent, make_application, make_server
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers


def _fake_command(result=None, error=None, status="succeeded"):
    return types.SimpleNamespace(
        status=types.SimpleNamespace(value=status), result=result, error=error
    )


def _connected_server(db_session):
    server = make_server(db_session)
    agent = make_agent(db_session, server)
    agent.status = AgentStatus.CONNECTED
    db_session.commit()
    return server


def test_analyze_returns_the_agents_findings(client, db_session, monkeypatch):
    login_as(client, db_session, role="Administrator", username="an-admin")
    server = _connected_server(db_session)
    seen = {}

    async def fake_submit(session, agent, command_type, payload, key, **kwargs):
        seen["type"], seen["payload"] = command_type.value, payload
        return _fake_command(
            {"fields": {"wsgi_module": {"value": "erp.wsgi", "status": "detected"}}}
        )

    monkeypatch.setattr(analyze_service.command_service, "submit_command_and_wait", fake_submit)
    response = client.post(
        "/applications/analyze",
        json={"server_id": str(server.id), "path": r"C:\apps\erp"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 200, response.text
    assert response.json()["fields"]["wsgi_module"]["value"] == "erp.wsgi"
    assert seen == {"type": "analyze_app", "payload": {"path": r"C:\apps\erp"}}


def test_analyze_needs_the_deploy_permission(client, db_session):
    login_as(client, db_session, role="Viewer", username="an-viewer")
    server = _connected_server(db_session)
    response = client.post(
        "/applications/analyze",
        json={"server_id": str(server.id), "path": "/srv/app"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 403


def test_analyze_explains_a_disconnected_agent(client, db_session):
    login_as(client, db_session, role="Administrator", username="an-admin2")
    server = make_server(db_session)
    make_agent(db_session, server).status = AgentStatus.DISCONNECTED
    db_session.commit()
    response = client.post(
        "/applications/analyze",
        json={"server_id": str(server.id), "path": "/srv/app"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 422
    assert "not currently connected" in response.json()["detail"]


def test_analyze_hints_when_the_agent_is_too_old(client, db_session, monkeypatch):
    login_as(client, db_session, role="Administrator", username="an-admin3")
    server = _connected_server(db_session)

    async def old_agent(*args, **kwargs):
        return _fake_command(error="unknown command type 'analyze_app'", status="failed")

    monkeypatch.setattr(analyze_service.command_service, "submit_command_and_wait", old_agent)
    response = client.post(
        "/applications/analyze",
        json={"server_id": str(server.id), "path": "/srv/app"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 422
    assert "too old" in response.json()["detail"]


def test_generate_secret_stores_an_encrypted_value_without_returning_it(client, db_session):
    login_as(client, db_session, role="Administrator", username="an-admin4")
    application = make_application(db_session)
    db_session.commit()
    response = client.post(
        f"/applications/{application.id}/secrets/generate",
        json={"key": "DJANGO_SECRET_KEY"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 204
    assert response.content == b""
    value = secret_service.get_secret_dict(db_session, application.id)["DJANGO_SECRET_KEY"]
    assert len(value) >= 60


def test_generate_secret_rejects_a_bad_name(client, db_session):
    login_as(client, db_session, role="Administrator", username="an-admin5")
    application = make_application(db_session)
    db_session.commit()
    response = client.post(
        f"/applications/{application.id}/secrets/generate",
        json={"key": "bad name; rm -rf"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 422


def test_import_env_stores_values_and_wipes_them_from_the_command_log(
    client, db_session, monkeypatch
):
    login_as(client, db_session, role="Administrator", username="an-admin6")
    server = make_server(db_session, os=ServerOS.WINDOWS)
    agent = make_agent(db_session, server)
    agent.status = AgentStatus.CONNECTED
    config = HealerYamlV1.model_validate(
        {
            "version": 1,
            "name": "import-test",
            "adapter": "windows-waitress-service",
            "server_ids": [str(server.id)],
            "source": {"type": "folder", "location": r"C:\apps\erp"},
            "windows": {
                "python_executable": r'"C:\Program Files\Python312\python.exe"',
                "wsgi_module": "erp.wsgi:application",
                "settings_module": "erp.settings",
            },
            "health": {"path": "/health/"},
            "ports": {"start": 9034, "end": 9039},
        }
    )
    application = application_service.create_application(db_session, config)
    db_session.commit()
    # Pasted quotes and a ":application" suffix are normalized away.
    assert config.windows.python_executable == r"C:\Program Files\Python312\python.exe"
    assert config.windows.wsgi_module == "erp.wsgi"
    command = _fake_command({"values": {"DB_PASSWORD": "hunter2"}, "missing": ["NOPE"]})

    async def fake_submit(session, agent, command_type, payload, key, **kwargs):
        assert payload["read_env_keys"] == ["DB_PASSWORD", "NOPE"]
        return command

    monkeypatch.setattr(analyze_service.command_service, "submit_command_and_wait", fake_submit)
    response = client.post(
        f"/applications/{application.id}/secrets/import-env",
        json={"keys": ["DB_PASSWORD", "NOPE"]},
        headers=csrf_headers(client),
    )
    assert response.status_code == 200, response.text
    assert response.json() == {"imported": ["DB_PASSWORD"], "missing": ["NOPE"]}
    assert "hunter2" not in response.text
    assert secret_service.get_secret_dict(db_session, application.id)["DB_PASSWORD"] == "hunter2"
    assert "hunter2" not in str(command.result)
