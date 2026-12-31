""".NET applications on the native adapters: the uptend.yaml rules, the
payloads sent to the Agent, which builds a release may be started from, and
refusing Agents too old to run them.
"""

import asyncio
import uuid
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.domain import app_validation
from app.domain.uptend_yaml import UptendYamlParseError, parse_uptend_yaml
from app.schemas.uptend_yaml import (
    END_OF_LIFE_DOTNET_VERSIONS,
    MANAGED_DOTNET_VERSIONS,
    WindowsAdapterConfig,
)
from app.services import application_service, deployment_service, placement_service
from app.services.deployment_service import (
    DeploymentSetupError,
    _build_deploy_release_payload,
    _build_start_instance_payload,
)
from tests.factories import make_application
from tests.test_node_runtime import SERVER_ID, _connected_linux_agent, _native, _node

DOTNET_YAML = """
version: 1
name: shop
adapter: windows-waitress-service
source:
  type: folder
  location: C:\\apps\\shop
windows:
  runtime: dotnet
  dotnet_version: 10.0
  project_file: src/Shop.Web
health:
  path: /health
ports:
  start: 9040
  end: 9041
"""


def _dotnet(**overrides) -> dict:
    return {"runtime": "dotnet", "dotnet_version": "10.0", **overrides}


# --- uptend.yaml -------------------------------------------------------------------


def test_offered_dotnet_versions_and_end_of_life_ones_are_among_them():
    assert MANAGED_DOTNET_VERSIONS == ("8.0", "9.0", "10.0", "11.0")
    assert set(END_OF_LIFE_DOTNET_VERSIONS) <= set(MANAGED_DOTNET_VERSIONS)


def test_a_dotnet_application_parses_from_yaml_with_an_unquoted_version():
    config = parse_uptend_yaml(DOTNET_YAML)
    assert config.windows.runtime == "dotnet"
    assert config.windows.dotnet_version == "10.0"
    # A folder may have a dot in its name; the Agent finds the project in it.
    assert config.windows.project_file == "src/Shop.Web"


@pytest.mark.parametrize(
    "value", ["10.0", 10.0, 10, "10", "net10.0", "NET10.0", "10.0.x", "10.0.405", " '10.0' "]
)
def test_dotnet_version_spellings_mean_the_channel(value):
    assert WindowsAdapterConfig.model_validate(_dotnet(dotnet_version=value)).dotnet_version == (
        "10.0"
    )


def test_a_dotnet_version_uptend_does_not_offer_is_refused_with_the_choices():
    with pytest.raises(UptendYamlParseError) as exc_info:
        parse_uptend_yaml(DOTNET_YAML.replace("dotnet_version: 10.0", "dotnet_version: 6.0"))
    assert ".NET 6.0 is not offered; choose one of 8.0, 9.0, 10.0, 11.0" in str(exc_info.value)
    with pytest.raises(ValidationError, match=r"\.NET 3\.1 is not offered"):
        WindowsAdapterConfig.model_validate(_dotnet(dotnet_version="netcoreapp3.1"))


def test_the_version_may_be_left_to_the_project():
    config = WindowsAdapterConfig.model_validate({"runtime": "dotnet"})
    assert config.dotnet_version is None and config.project_file is None
    assert config.build_configuration is None


@pytest.mark.parametrize(
    ("given", "stored"),
    [
        ("Shop.csproj", "Shop.csproj"),
        ("src\\Shop.Web\\Shop.Web.csproj", "src/Shop.Web/Shop.Web.csproj"),
        ("./src/Api.fsproj", "src/Api.fsproj"),
        ("src/Legacy.vbproj", "src/Legacy.vbproj"),
        (".", None),
        ("", None),
    ],
)
def test_project_files_are_stored_relative_with_forward_slashes(given, stored):
    assert WindowsAdapterConfig.model_validate(_dotnet(project_file=given)).project_file == stored


@pytest.mark.parametrize(
    ("bad", "message"),
    [
        ("Shop.sln", "not a solution"),
        ("Shop.slnx", "not a solution"),
        ("publish/Shop.dll", "set entry_assembly"),
        ("../Shop.csproj", "must be a path inside the project"),
        ("C:/src/Shop.csproj", "must be a path inside the project"),
    ],
)
def test_a_project_file_that_cannot_be_built_is_refused(bad, message):
    with pytest.raises(ValidationError, match=message):
        WindowsAdapterConfig.model_validate(_dotnet(project_file=bad))


def test_published_output_runs_its_dll_and_builds_nothing():
    config = WindowsAdapterConfig.model_validate(
        {
            "runtime": "dotnet",
            "entry_assembly": "publish\\Shop.dll",
            "build_configuration": "Release",
        }
    )
    assert config.entry_assembly == "publish/Shop.dll"
    assert config.dotnet_version is None and config.build_configuration is None
    with pytest.raises(ValidationError, match="the application's .dll"):
        WindowsAdapterConfig.model_validate(_dotnet(entry_assembly="publish/Shop.exe"))
    with pytest.raises(ValidationError, match="not both"):
        WindowsAdapterConfig.model_validate(
            _dotnet(project_file="Shop.csproj", entry_assembly="publish/Shop.dll")
        )


def test_a_build_configuration_is_a_name():
    assert (
        WindowsAdapterConfig.model_validate(_dotnet(build_configuration="Staging"))
    ).build_configuration == "Staging"
    for bad in ("Release;Debug", "-p:Foo=1", "Release Debug", "../x"):
        with pytest.raises(ValidationError, match="not a configuration name"):
            WindowsAdapterConfig.model_validate(_dotnet(build_configuration=bad))


def test_other_runtimes_settings_are_dropped_from_a_dotnet_application():
    config = WindowsAdapterConfig.model_validate(
        _dotnet(
            python_version="3.12",
            wsgi_module="erp.wsgi",
            settings_module="erp.settings",
            node_version="22",
            start_script="start",
            output_dir="dist",
        )
    )
    assert config.python_version is None and config.wsgi_module is None
    assert config.node_version is None and config.start_script is None
    assert config.output_dir is None
    # collectstatic's folder means nothing here; media storage only when asked.
    assert config.static_dir == "" and config.media_dir == ""
    shared = WindowsAdapterConfig.model_validate(_dotnet(media_dir="wwwroot/uploads"))
    assert shared.media_dir == "wwwroot/uploads"


def test_dotnet_settings_are_dropped_from_other_runtimes():
    node = WindowsAdapterConfig.model_validate(_node(dotnet_version="10.0", project_file="A"))
    assert node.dotnet_version is None and node.project_file is None
    python = WindowsAdapterConfig.model_validate(
        {
            "python_version": "3.12",
            "wsgi_module": "erp.wsgi",
            "settings_module": "erp.settings",
            "entry_assembly": "x.dll",
        }
    )
    assert python.entry_assembly is None


def test_a_python_application_mentions_dotnet_when_its_modules_are_missing():
    with pytest.raises(ValidationError, match="runtime: dotnet"):
        WindowsAdapterConfig.model_validate({"python_version": "3.12"})


# --- payloads ------------------------------------------------------------------------


@pytest.fixture
def secrets(monkeypatch):
    monkeypatch.setattr(
        deployment_service.secret_service,
        "get_secret_dict",
        lambda session, app_id: {"ConnectionStrings__Default": "Host=db;Database=shop"},
    )


@pytest.mark.parametrize("adapter", ["windows-waitress-service", "linux-systemd"])
def test_the_deploy_payload_carries_the_dotnet_settings_and_secrets(secrets, adapter):
    payload = _build_deploy_release_payload(
        None,
        SimpleNamespace(slug="shop", id="app-id"),
        SimpleNamespace(ref="1"),
        _native(adapter, **_dotnet(project_file="src/Shop.Web/Shop.Web.csproj")),
    )
    section = payload["windows" if adapter == "windows-waitress-service" else "native"]
    assert section["runtime"] == "dotnet" and section["dotnet_version"] == "10.0"
    assert section["project_file"] == "src/Shop.Web/Shop.Web.csproj"
    assert section["entry_assembly"] is None and section["build_configuration"] is None
    # NuGet feed credentials may come from the secrets; no Django settings.
    assert section["env"] == {"ConnectionStrings__Default": "Host=db;Database=shop"}


def test_the_start_payload_runs_what_the_release_built(secrets):
    data = "C:\\ProgramData\\Uptend"
    release = SimpleNamespace(
        server_artifacts={
            SERVER_ID: {
                "release_dir": f"{data}\\apps\\shop\\releases\\1",
                "venv_python": "",
                "dotnet_executable": f"{data}\\dotnet\\sdk-10.0.405-win-x64\\dotnet.exe",
                "dotnet_entry": f"{data}\\apps\\shop\\releases\\1\\.publish\\Shop.dll",
                "runtime": "dotnet",
            }
        }
    )
    instance = SimpleNamespace(
        service_name="Uptend-shop-9300", port=9300, application_id="app-id", server_id=SERVER_ID
    )
    payload = _build_start_instance_payload(
        None, release, instance, _native("windows-waitress-service", **_dotnet())
    )
    assert payload["runtime"] == "dotnet"
    assert payload["dotnet_executable"].endswith("dotnet.exe")
    assert payload["dotnet_entry"].endswith("\\.publish\\Shop.dll")
    assert payload["host"] == "0.0.0.0" and payload["port"] == 9300
    assert payload["log_dir"] == "C:\\ProgramData\\Uptend\\apps\\shop\\shared\\logs"
    assert payload["env"] == {"ConnectionStrings__Default": "Host=db;Database=shop"}
    assert "node_executable" not in payload and "start_script" not in payload


def test_the_start_payload_of_a_self_contained_build_has_no_dotnet(secrets):
    release = SimpleNamespace(
        server_artifacts={
            SERVER_ID: {
                "release_dir": "/var/lib/uptend/apps/shop/releases/1",
                "dotnet_executable": None,
                "dotnet_entry": "/var/lib/uptend/apps/shop/releases/1/out/Shop",
                "runtime": "dotnet",
            }
        }
    )
    instance = SimpleNamespace(
        service_name="uptend-shop-9300", port=9300, application_id="app-id", server_id=SERVER_ID
    )
    payload = _build_start_instance_payload(
        None, release, instance, _native(**_dotnet(entry_assembly="out/Shop.dll"))
    )
    assert payload["dotnet_executable"] == ""
    assert payload["dotnet_entry"].endswith("/out/Shop")
    assert "DJANGO_SETTINGS_MODULE" not in payload["env"]


def test_the_validate_payload_carries_the_dotnet_settings_to_the_agent():
    payload = app_validation._build_validate_app_payload(
        _native(**_dotnet(project_file="Shop.csproj"))
    )
    assert payload["native"]["runtime"] == "dotnet"
    assert payload["native"]["project_file"] == "Shop.csproj"


# --- which build can be started ------------------------------------------------------


def test_a_dotnet_build_is_only_started_as_a_dotnet_one():
    dotnet_build = {
        "release_dir": "/r",
        "dotnet_executable": "/d/dotnet",
        "dotnet_entry": "/r/.publish/Shop.dll",
        "runtime": "dotnet",
    }
    self_contained = {**dotnet_build, "dotnet_executable": "", "dotnet_entry": "/r/Shop"}
    ready = placement_service.artifact_ready
    assert ready(dotnet_build, "linux-systemd", "dotnet")
    assert ready(self_contained, "windows-waitress-service", "dotnet")
    assert not ready(dotnet_build, "linux-systemd", "node")
    assert not ready(dotnet_build, "linux-systemd", "python")
    assert not ready({"release_dir": "/r", "venv_python": "/v"}, "linux-systemd", "dotnet")
    assert not ready({**dotnet_build, "dotnet_entry": None}, "linux-systemd", "dotnet")


def test_recording_a_build_remembers_its_dotnet_and_entry():
    release = SimpleNamespace(server_artifacts=None)
    server = uuid.uuid4()
    placement_service.record_artifact(
        release,
        server,
        {
            "release_dir": "/r",
            "venv_python": "",
            "node_executable": "",
            "dotnet_executable": "/d/dotnet",
            "dotnet_entry": "/r/.publish/Shop.dll",
        },
        server,
        "dotnet",
    )
    artifact = release.server_artifacts[str(server)]
    assert artifact["runtime"] == "dotnet"
    assert artifact["dotnet_executable"] == "/d/dotnet"
    assert artifact["dotnet_entry"] == "/r/.publish/Shop.dll"
    assert placement_service.artifact_ready(artifact, "linux-systemd", "dotnet")


# --- Agents too old for .NET ---------------------------------------------------------


def test_only_agents_reporting_dotnet_runtime_run_dotnet():
    node_only = SimpleNamespace(capabilities={"features": ["check_health", "node_runtime"]})
    new = SimpleNamespace(capabilities={"features": ["node_runtime", "dotnet_runtime"]})
    assert placement_service.agent_runs_runtime(new, "dotnet")
    assert not placement_service.agent_runs_runtime(node_only, "dotnet")
    assert not placement_service.agent_runs_runtime(SimpleNamespace(capabilities=None), "dotnet")
    # .NET support says nothing about Node.js.
    dotnet_only = SimpleNamespace(capabilities={"features": ["dotnet_runtime"]})
    assert not placement_service.agent_runs_runtime(dotnet_only, "node")


def test_deploying_a_dotnet_application_to_an_old_agent_is_refused(db_session):
    server = _connected_linux_agent(db_session, ["check_health", "node_runtime"])
    config = _native(server_id=server.id, **_dotnet())
    application = application_service.create_application(db_session, config)
    with pytest.raises(DeploymentSetupError, match="too old to deploy .NET applications"):
        deployment_service.start_deployment(db_session, application, config, actor_id=None)


def test_validation_reports_an_agent_too_old_for_dotnet(db_session, monkeypatch):
    server = _connected_linux_agent(db_session, ["check_health", "node_runtime"])
    config = _native(server_id=server.id, **_dotnet())
    application = make_application(db_session)

    async def never_called(*args, **kwargs):
        raise AssertionError("an Agent that cannot run the app is not asked to check it")

    monkeypatch.setattr(app_validation.command_service, "submit_command_and_wait", never_called)
    issues = asyncio.run(
        app_validation._validate_one_agent(db_session, application, config, server.id)
    )
    assert [issue.field for issue in issues] == ["runtime"]
    assert "too old to deploy .NET applications" in issues[0].message
