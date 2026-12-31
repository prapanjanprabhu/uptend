""".NET applications hosted by IIS on a Windows server (hosting: iis): the
uptend.yaml rules, the payloads sent to the Agent, which builds may be
started under IIS, and refusing Agents that cannot host them.
"""

import uuid
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.db.models.enums import AgentStatus, ServerOS
from app.domain import app_validation
from app.domain.uptend_yaml import UptendYamlParseError, parse_uptend_yaml
from app.schemas.uptend_yaml import WindowsAdapterConfig
from app.services import application_service, deployment_service, placement_service
from app.services.deployment_service import (
    DeploymentSetupError,
    _build_deploy_release_payload,
    _build_start_instance_payload,
)
from tests.factories import make_agent, make_server
from tests.test_dotnet_runtime import _dotnet
from tests.test_node_runtime import SERVER_ID, _native, _node

FRAMEWORK_SITE_YAML = """
version: 1
name: intranet
adapter: windows-waitress-service
source:
  type: git
  location: https://git.example.com/corp/intranet.git
windows:
  runtime: dotnet
  hosting: iis
  site_dir: publish
health:
  path: /
ports:
  start: 9040
  end: 9041
"""


def _iis(**overrides) -> dict:
    return {"runtime": "dotnet", "hosting": "iis", **overrides}


# --- uptend.yaml -------------------------------------------------------------------


def test_a_dotnet_framework_site_parses_from_yaml():
    config = parse_uptend_yaml(FRAMEWORK_SITE_YAML)
    assert config.windows.hosting == "iis"
    assert config.windows.site_dir == "publish"
    assert config.windows.build_configuration is None


def test_hosting_defaults_to_a_service():
    assert WindowsAdapterConfig.model_validate(_dotnet()).hosting == "service"


def test_asp_net_core_can_be_built_for_iis():
    section = WindowsAdapterConfig.model_validate(_iis(project_file="Shop.csproj"))
    assert section.hosting == "iis" and section.project_file == "Shop.csproj"


@pytest.mark.parametrize(
    "section, message",
    [
        (_dotnet(site_dir="publish"), "set hosting: iis"),
        (_iis(site_dir="publish", project_file="Shop.csproj"), "not both"),
        (_iis(site_dir="publish", entry_assembly="out/Shop.dll"), "not both"),
        (_iis(site_dir="../publish"), "site_dir"),
        (_iis(site_dir="C:\\sites\\shop"), "site_dir"),
        ({"runtime": "dotnet", "hosting": "kestrel"}, "hosting"),
    ],
)
def test_iis_settings_that_cannot_work_are_refused(section, message):
    with pytest.raises(ValidationError, match=message):
        WindowsAdapterConfig.model_validate(section)


def test_iis_is_refused_on_a_linux_server():
    with pytest.raises(ValidationError, match="needs a Windows server"):
        _native("linux-systemd", **_iis())


def test_iis_settings_are_dropped_from_other_runtimes():
    section = WindowsAdapterConfig.model_validate(_node(hosting="iis", site_dir="publish"))
    assert section.hosting == "service" and section.site_dir is None


def test_a_site_dir_written_with_backslashes_is_refused_by_the_parser():
    with pytest.raises(UptendYamlParseError, match="site_dir"):
        parse_uptend_yaml(FRAMEWORK_SITE_YAML.replace("site_dir: publish", "site_dir: '..\\\\x'"))


# --- payloads ------------------------------------------------------------------------


@pytest.fixture
def secrets(monkeypatch):
    monkeypatch.setattr(
        deployment_service.secret_service,
        "get_secret_dict",
        lambda session, app_id: {"ConnectionStrings__Default": "Server=db;Password=x"},
    )


def test_the_deploy_payload_asks_for_an_iis_site(secrets):
    payload = _build_deploy_release_payload(
        None,
        SimpleNamespace(slug="intranet", id="app-id"),
        SimpleNamespace(ref="1"),
        _native("windows-waitress-service", **_iis(site_dir="publish")),
    )
    assert payload["windows"]["hosting"] == "iis"
    assert payload["windows"]["site_dir"] == "publish"


def _framework_release():
    data = "C:\\ProgramData\\Uptend"
    return SimpleNamespace(
        server_artifacts={
            SERVER_ID: {
                "release_dir": f"{data}\\apps\\intranet\\releases\\1",
                "venv_python": "",
                "dotnet_executable": "",
                "dotnet_entry": "",
                "iis_site_dir": f"{data}\\apps\\intranet\\releases\\1\\publish",
                "iis_site_kind": "framework",
                "runtime": "dotnet",
            }
        }
    )


def test_the_start_payload_names_the_site_the_release_built(secrets):
    instance = SimpleNamespace(
        service_name="Uptend-intranet-9300", port=9300, application_id="app-id", server_id=SERVER_ID
    )
    payload = _build_start_instance_payload(
        None,
        _framework_release(),
        instance,
        _native("windows-waitress-service", **_iis(site_dir="publish")),
    )
    assert payload["hosting"] == "iis"
    assert payload["iis_site_kind"] == "framework"
    assert payload["iis_site_dir"].endswith("\\releases\\1\\publish")
    assert payload["dotnet_entry"] == "" and payload["dotnet_executable"] == ""
    assert payload["log_dir"] == "C:\\ProgramData\\Uptend\\apps\\intranet\\shared\\logs"
    assert payload["env"] == {"ConnectionStrings__Default": "Server=db;Password=x"}


def test_a_service_start_payload_says_so(secrets):
    release = SimpleNamespace(
        server_artifacts={
            SERVER_ID: {
                "release_dir": "C:\\u\\apps\\shop\\releases\\1",
                "dotnet_executable": "C:\\u\\dotnet\\dotnet.exe",
                "dotnet_entry": "C:\\u\\apps\\shop\\releases\\1\\.publish\\Shop.dll",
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
    assert payload["hosting"] == "service"
    assert payload["iis_site_dir"] == "" and payload["iis_site_kind"] == ""


def test_the_validate_payload_carries_the_hosting_to_the_agent():
    payload = app_validation._build_validate_app_payload(
        _native("windows-waitress-service", **_iis(site_dir="publish"))
    )
    assert payload["windows"]["hosting"] == "iis"
    assert payload["windows"]["site_dir"] == "publish"


# --- which build can be started ------------------------------------------------------


def test_only_a_build_made_for_iis_is_started_under_iis():
    ready = placement_service.artifact_ready
    framework_site = _framework_release().server_artifacts[SERVER_ID]
    service_build = {
        "release_dir": "C:\\r",
        "dotnet_executable": "C:\\d\\dotnet.exe",
        "dotnet_entry": "C:\\r\\.publish\\Shop.dll",
        "runtime": "dotnet",
    }
    core_for_iis = {
        **service_build,
        "iis_site_dir": "C:\\r\\.publish",
        "iis_site_kind": "aspnetcore",
    }
    adapter = "windows-waitress-service"
    assert ready(framework_site, adapter, "dotnet", "iis")
    assert ready(core_for_iis, adapter, "dotnet", "iis")
    assert not ready(service_build, adapter, "dotnet", "iis")
    # A .NET Framework site cannot run as a service; ASP.NET Core can.
    assert not ready(framework_site, adapter, "dotnet", "service")
    assert ready(core_for_iis, adapter, "dotnet", "service")


def test_recording_a_build_remembers_its_site():
    release = SimpleNamespace(server_artifacts=None)
    server = uuid.uuid4()
    placement_service.record_artifact(
        release,
        server,
        {"release_dir": "C:\\r", "iis_site_dir": "C:\\r\\publish", "iis_site_kind": "framework"},
        server,
        "dotnet",
    )
    artifact = release.server_artifacts[str(server)]
    assert artifact["iis_site_dir"] == "C:\\r\\publish"
    assert artifact["iis_site_kind"] == "framework"
    assert placement_service.artifact_ready(artifact, "windows-waitress-service", "dotnet", "iis")


def test_the_hosting_of_a_config():
    assert placement_service.native_hosting(_native("windows-waitress-service", **_iis())) == "iis"
    assert placement_service.native_hosting(_native(**_dotnet())) == "service"
    assert placement_service.native_hosting(_native(**_node())) is None
    capability = placement_service.native_capability
    assert capability(_native("windows-waitress-service", **_iis())) == "dotnet-iis"
    assert capability(_native(**_dotnet())) == "dotnet"


# --- Agents that cannot host under IIS -----------------------------------------------


def _connected_windows_agent(db_session, features):
    server = make_server(db_session, os=ServerOS.WINDOWS)
    make_agent(
        db_session,
        server=server,
        status=AgentStatus.CONNECTED,
        capabilities={
            "os": "windows",
            "adapters": ["windows-waitress-service"],
            "features": features,
        },
    )
    return server


def test_hosting_under_iis_needs_an_agent_reporting_it():
    dotnet_only = SimpleNamespace(capabilities={"features": ["dotnet_runtime"]})
    new = SimpleNamespace(capabilities={"features": ["dotnet_runtime", "iis_hosting"]})
    assert placement_service.agent_runs_runtime(new, "dotnet-iis")
    assert not placement_service.agent_runs_runtime(dotnet_only, "dotnet-iis")


def test_deploying_under_iis_to_an_agent_without_it_is_refused(db_session):
    server = _connected_windows_agent(db_session, ["check_health", "dotnet_runtime"])
    config = _native("windows-waitress-service", server_id=server.id, **_iis())
    application = application_service.create_application(db_session, config)
    with pytest.raises(DeploymentSetupError, match="too old to deploy .NET applications under IIS"):
        deployment_service.start_deployment(db_session, application, config, actor_id=None)
