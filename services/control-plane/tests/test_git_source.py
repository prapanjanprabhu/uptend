"""Git sources on the native adapters: the uptend.yaml rules, the encrypted
access token, what Agents are sent, pinning a release to one commit, and
refusing Agents too old to read a repository.
"""

import asyncio
import re
import types
import uuid

import pytest
from pydantic import ValidationError

from app.db.models.application import Application
from app.db.models.enums import AgentStatus, ServerOS
from app.domain import app_validation
from app.schemas.commands import _redact
from app.schemas.uptend_yaml import SourceConfig, UptendYamlV1, git_origin, git_url_problem
from app.services import (
    analyze_service,
    application_service,
    deployment_service,
    git_source_service,
)
from app.services.deployment_service import DeploymentSetupError, _build_deploy_release_payload
from tests.factories import make_agent, make_application, make_release, make_server
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers

REPO = "https://github.com/acme/shop.git"
ALL_FEATURES = ["check_health", "node_runtime", "git_source"]


def _git_config(server_id, **source) -> UptendYamlV1:
    return UptendYamlV1.model_validate(
        {
            "version": 1,
            "name": "Shop",
            "adapter": "linux-systemd",
            "server_id": str(server_id),
            "source": {"type": "git", "location": REPO, "ref": "main", **source},
            "linux_systemd": {"runtime": "static", "output_dir": "dist", "node_version": "22"},
            "health": {"path": "/"},
            "ports": {"start": 9400, "end": 9405},
        }
    )


def _fake_command(payload=None, result=None, status="succeeded", error=None):
    return types.SimpleNamespace(
        status=types.SimpleNamespace(value=status), payload=payload, result=result, error=error
    )


def _connected_agent(db_session, features=ALL_FEATURES):
    server = make_server(db_session, os=ServerOS.LINUX)
    make_agent(
        db_session,
        server,
        status=AgentStatus.CONNECTED,
        capabilities={"adapters": ["linux-systemd"], "features": features},
    )
    db_session.commit()
    return server


# --- uptend.yaml -------------------------------------------------------------------


def test_a_git_source_keeps_its_branch_username_and_subdirectory():
    source = SourceConfig.model_validate(
        {
            "type": "git",
            "location": f"  {REPO} ",
            "ref": " release/2.4 ",
            "username": "x-token-auth",
            "subdirectory": ".\\apps\\web\\",
        }
    )
    assert source.location == REPO
    assert source.ref == "release/2.4"
    assert source.username == "x-token-auth"
    assert source.subdirectory == "apps/web"


@pytest.mark.parametrize("subdirectory", ["", ".", "./"])
def test_the_repository_root_needs_no_subdirectory(subdirectory):
    source = SourceConfig.model_validate(
        {"type": "git", "location": REPO, "subdirectory": subdirectory, "ref": ""}
    )
    assert source.subdirectory is None and source.ref is None


@pytest.mark.parametrize(
    ("location", "problem"),
    [
        ("git@github.com:acme/shop.git", "SSH addresses are not supported"),
        ("ssh://git@github.com/acme/shop.git", "SSH addresses are not supported"),
        ("https://me:ghp_x@github.com/acme/shop.git", "must not contain a username or password"),
        ("https://github.com/acme/shop.git?ref=main", "must not contain '?' or '#'"),
        ("file:///srv/repos/shop", "must start with https://"),
        ("C:\\repos\\shop", "is not a repository address"),
        ("github.com/acme/shop", "is not a repository address"),
    ],
)
def test_addresses_a_git_source_cannot_use(location, problem):
    with pytest.raises(ValidationError, match=re.escape(problem)):
        SourceConfig.model_validate({"type": "git", "location": location})


def test_plain_http_is_allowed_only_without_a_token():
    assert git_url_problem("http://git.local:3000/acme/shop.git") is None
    assert "only sent over https://" in git_url_problem(
        "http://git.local:3000/acme/shop.git", has_token=True
    )


@pytest.mark.parametrize("ref", ["a..b", "-main", "main.lock", "a b", "feature/", "a~1"])
def test_refs_that_are_not_branch_tag_or_commit_names_are_refused(ref):
    with pytest.raises(ValidationError, match="is not a branch, tag or commit name"):
        SourceConfig.model_validate({"type": "git", "location": REPO, "ref": ref})


def test_git_only_settings_are_refused_for_a_folder():
    with pytest.raises(ValidationError, match="only for a git source"):
        SourceConfig.model_validate(
            {"type": "folder", "location": "/srv/shop", "subdirectory": "web"}
        )


def test_the_origin_is_scheme_host_and_port():
    assert git_origin("https://GitHub.com/acme/shop.git") == "https://github.com"
    assert git_origin("http://git.local:3000/a/b") == "http://git.local:3000"


# --- the stored token -------------------------------------------------------------


def test_the_token_is_stored_encrypted_and_only_for_a_git_source(db_session):
    server = make_server(db_session)
    application = application_service.create_application(db_session, _git_config(server.id))
    git_source_service.set_token(db_session, application.id, "  ghp_secret  ")
    source = git_source_service.source_of(db_session, application.id)
    assert source.encrypted_token and "ghp_secret" not in source.encrypted_token
    assert git_source_service.token_for(db_session, application.id) == "ghp_secret"

    with pytest.raises(git_source_service.GitSourceError, match="single line"):
        git_source_service.set_token(db_session, application.id, "a\nb")

    folder = make_application(db_session)
    with pytest.raises(git_source_service.GitSourceError, match="Git repository"):
        git_source_service.set_token(db_session, folder.id, "ghp_secret")


@pytest.mark.parametrize(
    ("new_source", "kept"),
    [
        ({"location": "https://github.com/acme/other.git"}, True),
        ({"location": "https://evil.example.com/acme/shop.git"}, False),
        ({"location": "http://github.com/acme/shop.git"}, False),
    ],
)
def test_the_token_never_follows_the_source_to_another_host(db_session, new_source, kept):
    server = make_server(db_session)
    application = application_service.create_application(db_session, _git_config(server.id))
    git_source_service.set_token(db_session, application.id, "ghp_secret")
    application_service.update_application(
        db_session, application, _git_config(server.id, **new_source)
    )
    assert (git_source_service.token_for(db_session, application.id) is not None) == kept


def test_switching_to_a_folder_forgets_the_token(db_session):
    server = make_server(db_session)
    application = application_service.create_application(db_session, _git_config(server.id))
    git_source_service.set_token(db_session, application.id, "ghp_secret")
    folder = _git_config(server.id).model_copy(
        update={"source": SourceConfig(type="folder", location="/srv/shop")}
    )
    application_service.update_application(db_session, application, folder)
    assert git_source_service.source_of(db_session, application.id).encrypted_token is None


# --- what the Agent is sent ---------------------------------------------------------


def test_a_folder_source_is_sent_as_before():
    source = SourceConfig(type="folder", location="/srv/shop", ref=None)
    assert git_source_service.agent_source(source, "ignored", "a" * 40) == {
        "type": "folder",
        "location": "/srv/shop",
        "ref": None,
    }


def test_the_deploy_payload_carries_the_token_and_the_releases_commit(db_session):
    server = make_server(db_session)
    config = _git_config(server.id, subdirectory="web", username="x-token-auth")
    application = application_service.create_application(db_session, config)
    git_source_service.set_token(db_session, application.id, "ghp_secret")

    first = _build_deploy_release_payload(
        db_session, application, types.SimpleNamespace(ref="1", source_commit=None), config
    )
    assert first["source"] == {
        "type": "git",
        "location": REPO,
        "ref": "main",
        "username": "x-token-auth",
        "subdirectory": "web",
        "token": "ghp_secret",
    }
    again = _build_deploy_release_payload(
        db_session, application, types.SimpleNamespace(ref="1", source_commit="c" * 40), config
    )
    assert again["source"]["commit"] == "c" * 40


def test_a_release_remembers_the_commit_it_was_built_from(db_session, monkeypatch):
    server = make_server(db_session)
    other = make_server(db_session)
    config = _git_config(server.id)
    application = application_service.create_application(db_session, config)
    release = make_release(db_session, application, ref="20261214180000")
    sent = []

    async def fake_submit(session, agent, command_type, payload, **kwargs):
        sent.append(payload)
        return _fake_command(
            payload=payload,
            result={"ok": True, "steps": [], "release_dir": "/r", "source_commit": "B" * 40},
        )

    monkeypatch.setattr(deployment_service.command_service, "submit_command_and_wait", fake_submit)
    deployment = types.SimpleNamespace(id=uuid.uuid4())
    for target in (server.id, other.id):
        assert asyncio.run(
            deployment_service.ensure_release_artifact(
                db_session, deployment, application, release, config, object(), target
            )
        )
    assert release.source_commit == "b" * 40
    assert "commit" not in sent[0]["source"]
    assert sent[1]["source"]["commit"] == "b" * 40


@pytest.mark.parametrize(
    ("result", "commit"),
    [
        ({"source_commit": "A" * 40}, "a" * 40),
        ({"source_commit": "abc123"}, None),
        ({"source_commit": "../../etc"}, None),
        ({}, None),
        (None, None),
    ],
)
def test_only_a_full_commit_hash_is_recorded(result, commit):
    assert git_source_service.built_commit(result) == commit


def test_a_finished_command_keeps_no_plaintext_token():
    session = types.SimpleNamespace(flush=lambda: None)
    payload = {"source": {"type": "git", "location": REPO, "token": "ghp_secret"}}
    running = _fake_command(payload=payload, status="running")
    git_source_service.scrub_token(session, running)
    assert running.payload["source"]["token"] == "ghp_secret"
    finished = _fake_command(payload=payload, status="succeeded")
    git_source_service.scrub_token(session, finished)
    assert finished.payload["source"]["token"] == "[REDACTED]"
    assert payload["source"]["token"] == "ghp_secret"  # the original dict is not changed


def test_the_command_api_masks_the_token():
    redacted = _redact({"source": {"token": "ghp_secret", "location": REPO}, "token": ""})
    assert redacted == {"source": {"token": "[REDACTED]", "location": REPO}, "token": ""}


# --- Agents too old to read a repository -----------------------------------------


def test_deploying_from_git_to_an_old_agent_is_refused(db_session):
    server = _connected_agent(db_session, ["check_health", "node_runtime"])
    config = _git_config(server.id)
    application = application_service.create_application(db_session, config)
    with pytest.raises(DeploymentSetupError, match="too old to deploy from a Git repository"):
        deployment_service.start_deployment(db_session, application, config, actor_id=None)


def test_validation_reports_an_agent_too_old_for_git(db_session, monkeypatch):
    server = _connected_agent(db_session, ["check_health", "node_runtime"])
    config = _git_config(server.id)
    application = make_application(db_session)

    async def never_called(*args, **kwargs):
        raise AssertionError("an old Agent must not be asked")

    monkeypatch.setattr(app_validation.command_service, "submit_command_and_wait", never_called)
    issues = asyncio.run(
        app_validation._validate_one_agent(db_session, application, config, server.id)
    )
    assert [(i.field, i.severity) for i in issues] == [("source.type", "error")]


def test_validation_sends_the_token_and_waits_for_the_checkout(db_session, monkeypatch):
    server = _connected_agent(db_session)
    config = _git_config(server.id)
    application = application_service.create_application(db_session, config)
    git_source_service.set_token(db_session, application.id, "ghp_secret")
    seen = {}

    async def fake_submit(session, agent, command_type, payload, key, **kwargs):
        seen["token"] = payload["source"]["token"]
        seen["wait"] = kwargs["wait_seconds"]
        return _fake_command(payload=payload, result={"checks": []})

    monkeypatch.setattr(app_validation.command_service, "submit_command_and_wait", fake_submit)
    issues = asyncio.run(
        app_validation._validate_one_agent(db_session, application, config, server.id)
    )
    assert issues == []
    assert seen == {"token": "ghp_secret", "wait": 120.0}


# --- API --------------------------------------------------------------------------


def _create_git_app(client, db_session, **source) -> dict:
    login_as(client, db_session, role="Administrator", username=f"git-{uuid.uuid4().hex[:6]}")
    server = client.post(
        "/servers",
        json={"name": "target", "hostname": f"srv-{uuid.uuid4().hex[:8]}.internal", "os": "linux"},
        headers=csrf_headers(client),
    )
    assert server.status_code == 201, server.text
    config = _git_config(server.json()["id"], **source).model_dump(mode="json")
    created = client.post("/applications", json=config, headers=csrf_headers(client))
    assert created.status_code == 201, created.text
    return created.json()


def test_the_token_api_is_write_only(client, db_session):
    app = _create_git_app(client, db_session)
    assert app["source_token_set"] is False
    url = f"/applications/{app['id']}/source/token"

    saved = client.put(url, json={"token": "ghp_secret"}, headers=csrf_headers(client))
    assert saved.status_code == 204, saved.text
    view = client.get(f"/applications/{app['id']}")
    assert view.json()["source_token_set"] is True
    assert "ghp_secret" not in view.text
    listed = client.get("/applications")
    assert [a["source_token_set"] for a in listed.json() if a["id"] == app["id"]] == [True]

    # Moving the repository to another host forgets the token.
    config = view.json()["config"]
    config["source"]["location"] = "https://gitlab.example.com/acme/shop.git"
    moved = client.patch(f"/applications/{app['id']}", json=config, headers=csrf_headers(client))
    assert moved.status_code == 200, moved.text
    assert moved.json()["source_token_set"] is False

    client.put(url, json={"token": "glpat_secret"}, headers=csrf_headers(client))
    cleared = client.delete(url, headers=csrf_headers(client))
    assert cleared.status_code == 204
    assert client.get(f"/applications/{app['id']}").json()["source_token_set"] is False


def test_a_viewer_cannot_set_the_token(client, db_session):
    app = _create_git_app(client, db_session)
    login_as(client, db_session, role="Viewer", username=f"v-{uuid.uuid4().hex[:6]}")
    response = client.put(
        f"/applications/{app['id']}/source/token",
        json={"token": "ghp_secret"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 403


def test_analyzing_a_repository_uses_the_typed_or_the_stored_token(client, db_session, monkeypatch):
    app = _create_git_app(client, db_session)
    client.put(
        f"/applications/{app['id']}/source/token",
        json={"token": "ghp_stored"},
        headers=csrf_headers(client),
    )
    server = _connected_agent(db_session)
    sent = []

    async def fake_submit(session, agent, command_type, payload, key, **kwargs):
        sent.append(payload["source"].get("token"))
        return _fake_command(payload=payload, result={"kind": "node", "source_commit": "a" * 40})

    monkeypatch.setattr(analyze_service.command_service, "submit_command_and_wait", fake_submit)

    def analyze(**body):
        return client.post(
            "/applications/analyze",
            json={"server_id": str(server.id), **body},
            headers=csrf_headers(client),
        )

    git = {"type": "git", "location": REPO}
    assert analyze(git=git, token="ghp_typed").status_code == 200
    assert analyze(git=git, application_id=app["id"]).status_code == 200
    other_host = {"type": "git", "location": "https://evil.example.com/acme/shop.git"}
    assert analyze(git=other_host, application_id=app["id"]).status_code == 200
    assert sent == ["ghp_typed", "ghp_stored", None]

    assert analyze(git=git, path="/srv/shop").status_code == 422
    http_with_token = {"type": "git", "location": "http://git.local/acme/shop.git"}
    assert analyze(git=http_with_token, token="t").status_code == 422


def test_analyzing_a_repository_needs_a_new_agent(client, db_session):
    login_as(client, db_session, role="Administrator", username=f"g-{uuid.uuid4().hex[:6]}")
    server = _connected_agent(db_session, ["check_health", "node_runtime"])
    response = client.post(
        "/applications/analyze",
        json={"server_id": str(server.id), "git": {"type": "git", "location": REPO}},
        headers=csrf_headers(client),
    )
    assert response.status_code == 422
    assert "too old to read a Git repository" in response.json()["detail"]


def test_env_values_cannot_be_imported_from_a_repository(client, db_session):
    app = _create_git_app(client, db_session)
    response = client.post(
        f"/applications/{app['id']}/secrets/import-env",
        json={"keys": ["SECRET_KEY"]},
        headers=csrf_headers(client),
    )
    assert response.status_code == 422
    assert "only for a folder" in response.json()["detail"]


def test_releases_report_their_commit(client, db_session):
    app = _create_git_app(client, db_session)
    make_release(
        db_session,
        db_session.get(Application, uuid.UUID(app["id"])),
        ref="20261214180000",
        source_commit="d" * 40,
    )
    db_session.commit()
    releases = client.get(f"/applications/{app['id']}/releases").json()
    assert [r["source_commit"] for r in releases] == ["d" * 40]
