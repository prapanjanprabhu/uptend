"""Node.js applications and static sites on the native adapters: the
uptend.yaml rules, the payloads sent to the Agent, which builds a release
may be started from, and refusing Agents too old to run them.
"""

import asyncio
import uuid
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.db.models.enums import AgentStatus, ServerOS
from app.domain import app_validation
from app.domain.uptend_yaml import UptendYamlParseError, parse_uptend_yaml
from app.schemas.uptend_yaml import (
    END_OF_LIFE_NODE_VERSIONS,
    MANAGED_NODE_VERSIONS,
    UptendYamlV1,
    WindowsAdapterConfig,
)
from app.services import application_service, deployment_service, placement_service
from app.services.deployment_service import (
    DeploymentSetupError,
    _build_deploy_release_payload,
    _build_start_instance_payload,
)
from tests.factories import make_agent, make_application, make_server

SERVER_ID = "00000000-0000-0000-0000-000000000001"

NODE_YAML = """
version: 1
name: shop
adapter: windows-waitress-service
source:
  type: folder
  location: C:\\apps\\shop
windows:
  runtime: node
  node_version: 22
  start_script: start
health:
  path: /
ports:
  start: 9040
  end: 9041
"""


def _native(adapter: str = "linux-systemd", server_id=SERVER_ID, **section) -> UptendYamlV1:
    key = "linux_systemd" if adapter == "linux-systemd" else "windows"
    return UptendYamlV1.model_validate(
        {
            "version": 1,
            "name": "Shop",
            "adapter": adapter,
            "server_id": str(server_id),
            "source": {"type": "folder", "location": "/srv/shop"},
            key: section,
            "health": {"path": "/"},
            "ports": {"start": 9300, "end": 9305},
        }
    )


def _node(**overrides) -> dict:
    return {"runtime": "node", "node_version": "22", "start_script": "start", **overrides}


def _static(**overrides) -> dict:
    return {"runtime": "static", "node_version": "24", "output_dir": "dist", **overrides}


# --- uptend.yaml -------------------------------------------------------------------


def test_offered_node_versions_and_end_of_life_ones_are_among_them():
    assert MANAGED_NODE_VERSIONS == ("20", "22", "24", "26")
    assert set(END_OF_LIFE_NODE_VERSIONS) <= set(MANAGED_NODE_VERSIONS)


def test_a_node_application_parses_from_yaml_with_an_unquoted_version():
    config = parse_uptend_yaml(NODE_YAML)
    assert config.windows.runtime == "node"
    assert config.windows.node_version == "22"
    assert config.windows.start_script == "start"


@pytest.mark.parametrize("value", ["22", 22, 22.0, "v22", "22.x", " '22' "])
def test_node_version_spellings_mean_the_major_version(value):
    assert WindowsAdapterConfig.model_validate(_node(node_version=value)).node_version == "22"


def test_a_node_version_uptend_does_not_offer_is_refused_with_the_choices():
    with pytest.raises(UptendYamlParseError) as exc_info:
        parse_uptend_yaml(NODE_YAML.replace("node_version: 22", "node_version: 18"))
    assert "Node.js 18 is not offered; choose one of 20, 22, 24, 26" in str(exc_info.value)


def test_a_node_application_needs_a_version_and_exactly_one_way_to_start():
    with pytest.raises(ValidationError, match="choose a Node.js version"):
        WindowsAdapterConfig.model_validate(_node(node_version=None))
    with pytest.raises(ValidationError, match="exactly one"):
        WindowsAdapterConfig.model_validate(_node(start_script=None))
    with pytest.raises(ValidationError, match="exactly one"):
        WindowsAdapterConfig.model_validate(_node(start_file="dist/main.js"))
    config = WindowsAdapterConfig.model_validate(
        _node(start_script="", start_file="dist/main.js", start_args=["--port-from-env"])
    )
    assert config.start_script is None and config.start_file == "dist/main.js"


def test_a_static_site_needs_an_output_folder_but_not_always_node():
    with pytest.raises(ValidationError, match="set output_dir"):
        WindowsAdapterConfig.model_validate(_static(output_dir=None))
    plain = WindowsAdapterConfig.model_validate({"runtime": "static", "output_dir": "."})
    assert plain.node_version is None and plain.output_dir == "."


@pytest.mark.parametrize(
    ("given", "stored"),
    [
        ("dist", "dist"),
        ("./dist/", "dist"),
        ("dist\\app\\browser", "dist/app/browser"),
        ("./", "."),
    ],
)
def test_paths_are_stored_relative_with_forward_slashes(given, stored):
    assert WindowsAdapterConfig.model_validate(_static(output_dir=given)).output_dir == stored


@pytest.mark.parametrize(
    "bad", ["../site", "dist/../../etc", "/var/www", "C:/site", "C:\\site", "/"]
)
def test_paths_outside_the_project_are_refused(bad):
    with pytest.raises(ValidationError, match="must be a path inside the project"):
        WindowsAdapterConfig.model_validate(_static(output_dir=bad))
    with pytest.raises(ValidationError, match="must be a path inside the project"):
        WindowsAdapterConfig.model_validate(_node(start_script=None, start_file=bad))


def test_python_settings_are_dropped_from_a_node_application():
    config = WindowsAdapterConfig.model_validate(
        _node(python_version="3.12", wsgi_module="erp.wsgi", settings_module="erp.settings")
    )
    assert config.python_version is None and config.wsgi_module is None
    assert config.settings_module is None
    # collectstatic's folder means nothing here, and media storage is only
    # shared when asked for: a project may have real folders of these names.
    assert config.static_dir == "" and config.media_dir == ""
    assert WindowsAdapterConfig.model_validate(_node(media_dir="uploads")).media_dir == "uploads"


def test_build_script_unset_and_empty_mean_different_things():
    assert WindowsAdapterConfig.model_validate(_node()).build_script is None
    assert WindowsAdapterConfig.model_validate(_node(build_script="")).build_script == ""
    assert WindowsAdapterConfig.model_validate(_node(build_script="build:prod")).build_script == (
        "build:prod"
    )


def test_a_python_application_still_needs_its_django_modules():
    with pytest.raises(ValidationError, match="needs wsgi_module and settings_module"):
        WindowsAdapterConfig.model_validate({"python_version": "3.12"})
    config = WindowsAdapterConfig.model_validate(
        {"python_version": "3.12", "wsgi_module": "erp.wsgi", "settings_module": "erp.settings"}
    )
    assert config.runtime == "python" and config.static_dir == "static"


# --- payloads ------------------------------------------------------------------------


@pytest.fixture
def secrets(monkeypatch):
    monkeypatch.setattr(
        deployment_service.secret_service,
        "get_secret_dict",
        lambda session, app_id: {"DATABASE_URL": "postgres://db/shop"},
    )


def test_the_deploy_payload_carries_the_node_settings_and_no_django_settings(secrets):
    payload = _build_deploy_release_payload(
        None,
        SimpleNamespace(slug="shop", id="app-id"),
        SimpleNamespace(ref="1"),
        _native(**_node(build_script="")),
    )
    native = payload["native"]
    assert native["runtime"] == "node" and native["node_version"] == "22"
    assert native["build_script"] == "" and native["start_script"] == "start"
    assert native["env"] == {"DATABASE_URL": "postgres://db/shop"}


def test_the_start_payload_runs_the_node_the_release_was_built_with(secrets):
    release = SimpleNamespace(
        server_artifacts={
            SERVER_ID: {
                "release_dir": "/var/lib/uptend/apps/shop/releases/1",
                "venv_python": "",
                "node_executable": "/var/lib/uptend/node/node-v22.24.0-linux-x64/bin/node",
                "runtime": "node",
            }
        }
    )
    instance = SimpleNamespace(
        service_name="uptend-shop-9300", port=9300, application_id="app-id", server_id=SERVER_ID
    )
    payload = _build_start_instance_payload(
        None, release, instance, _native(**_node(start_script=None, start_file="dist/main.js"))
    )
    assert payload["runtime"] == "node"
    assert payload["node_executable"].endswith("/bin/node")
    assert payload["start_file"] == "dist/main.js" and payload["start_script"] is None
    assert payload["log_dir"] == "/var/lib/uptend/apps/shop/shared/logs"
    assert "DJANGO_SETTINGS_MODULE" not in payload["env"]


def test_the_start_payload_of_a_static_site_names_its_folder(secrets):
    release = SimpleNamespace(
        server_artifacts={SERVER_ID: {"release_dir": "C:\\Uptend\\apps\\site\\releases\\1"}}
    )
    instance = SimpleNamespace(
        service_name="Uptend-site-9300", port=9300, application_id="app-id", server_id=SERVER_ID
    )
    payload = _build_start_instance_payload(
        None,
        release,
        instance,
        _native("windows-waitress-service", **_static(spa_fallback=True)),
    )
    assert payload["runtime"] == "static"
    assert payload["output_dir"] == "dist" and payload["spa_fallback"] is True


def test_the_validate_payload_carries_the_runtime_to_the_agent():
    payload = app_validation._build_validate_app_payload(_native(**_static()))
    assert payload["native"]["runtime"] == "static"
    assert payload["native"]["output_dir"] == "dist"


# --- which build can be started ------------------------------------------------------


def test_a_build_is_only_started_by_the_runtime_it_was_made_for():
    python_build = {"release_dir": "/r", "venv_python": "/r/.venv/bin/python"}
    node_build = {
        "release_dir": "/r",
        "venv_python": "",
        "node_executable": "/n",
        "runtime": "node",
    }
    static_build = {"release_dir": "/r", "runtime": "static"}
    ready = placement_service.artifact_ready
    assert ready(python_build, "linux-systemd", "python")
    assert not ready(python_build, "linux-systemd", "node")
    assert ready(node_build, "linux-systemd", "node")
    assert not ready(node_build, "linux-systemd", "python")
    assert not ready(node_build, "linux-systemd", "static")
    assert ready(static_build, "linux-systemd", "static")
    assert not ready({**node_build, "node_executable": None}, "linux-systemd", "node")


def test_recording_a_build_remembers_its_runtime_and_node():
    release = SimpleNamespace(server_artifacts=None)
    server = uuid.uuid4()
    placement_service.record_artifact(
        release,
        server,
        {"release_dir": "/r", "venv_python": "", "node_executable": "/n/bin/node"},
        server,
        "node",
    )
    artifact = release.server_artifacts[str(server)]
    assert artifact["runtime"] == "node" and artifact["node_executable"] == "/n/bin/node"
    assert placement_service.artifact_ready(artifact, "linux-systemd", "node")


# --- Agents too old for Node.js ------------------------------------------------------


def test_only_agents_reporting_node_runtime_run_node_and_static():
    old = SimpleNamespace(capabilities={"features": ["check_health"]})
    new = SimpleNamespace(capabilities={"features": ["check_health", "node_runtime"]})
    unknown = SimpleNamespace(capabilities=None)
    for runtime in ("node", "static"):
        assert placement_service.agent_runs_runtime(new, runtime)
        assert not placement_service.agent_runs_runtime(old, runtime)
        assert not placement_service.agent_runs_runtime(unknown, runtime)
    for runtime in ("python", None):
        assert placement_service.agent_runs_runtime(unknown, runtime)


def _connected_linux_agent(db_session, features):
    server = make_server(db_session, os=ServerOS.LINUX)
    make_agent(
        db_session,
        server=server,
        status=AgentStatus.CONNECTED,
        capabilities={"os": "linux", "adapters": ["linux-systemd"], "features": features},
    )
    return server


def test_deploying_a_node_application_to_an_old_agent_is_refused(db_session):
    server = _connected_linux_agent(db_session, ["check_health"])
    config = _native(server_id=server.id, **_node())
    application = application_service.create_application(db_session, config)
    with pytest.raises(DeploymentSetupError, match="too old to deploy Node.js"):
        deployment_service.start_deployment(db_session, application, config, actor_id=None)


def test_validation_reports_an_agent_too_old_for_node(db_session, monkeypatch):
    server = _connected_linux_agent(db_session, ["check_health"])
    config = _native(server_id=server.id, **_static())
    application = make_application(db_session)

    async def never_called(*args, **kwargs):
        raise AssertionError("an Agent that cannot run the app is not asked to check it")

    monkeypatch.setattr(app_validation.command_service, "submit_command_and_wait", never_called)
    issues = asyncio.run(
        app_validation._validate_one_agent(db_session, application, config, server.id)
    )
    assert [issue.field for issue in issues] == ["runtime"]
    assert "too old to deploy Node.js" in issues[0].message
