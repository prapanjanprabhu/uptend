"""The native Linux adapter (`linux-systemd`): schema rules and the payloads
the Control Plane builds for it. Pure unit tests (no database, no Agent): the
real deploy/start round trip on a Linux host is the Go agent's side.
"""

from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.db.models.enums import AdapterType
from app.schemas.healer_yaml import HealerYamlV1
from app.services import deployment_service
from app.services.deployment_service import (
    _build_deploy_release_payload,
    _build_start_instance_payload,
    _shared_log_dir,
)

SERVER_ID = "00000000-0000-0000-0000-000000000001"


def _config(**overrides) -> dict:
    config = {
        "version": 1,
        "name": "Native Linux App",
        "adapter": "linux-systemd",
        "server_id": SERVER_ID,
        "source": {"type": "folder", "location": "/srv/erp"},
        "linux_systemd": {
            "python_executable": "/usr/bin/python3",
            "wsgi_module": "erp.wsgi",
            "settings_module": "erp.settings.production",
        },
        "health": {"path": "/health/"},
        "ports": {"start": 9300, "end": 9305},
        "replicas": {"min": 1, "max": 2},
        "secrets": [],
    }
    config.update(overrides)
    return config


def test_adapter_type_enum_has_the_native_linux_member():
    assert AdapterType("linux-systemd") is AdapterType.LINUX_SYSTEMD


def test_valid_linux_systemd_config_parses_with_windows_style_defaults():
    config = HealerYamlV1.model_validate(_config())
    assert config.linux_systemd is not None
    assert config.linux_systemd.requirements_file == "requirements.txt"
    assert config.linux_systemd.manage_py == "manage.py"
    assert config.linux_systemd.log_dir == "logs"
    assert config.windows is None and config.linux is None


def test_linux_systemd_requires_its_own_section():
    with pytest.raises(ValidationError, match="linux_systemd"):
        HealerYamlV1.model_validate(_config(linux_systemd=None))


@pytest.mark.parametrize("source_type", ["dockerfile", "image"])
def test_linux_systemd_rejects_docker_source_types(source_type):
    with pytest.raises(ValidationError, match="folder.*git"):
        HealerYamlV1.model_validate(_config(source={"type": source_type, "location": "x"}))


def test_linux_systemd_accepts_a_git_source():
    config = HealerYamlV1.model_validate(
        _config(source={"type": "git", "location": "https://example.com/erp.git", "ref": "main"})
    )
    assert config.source.type == "git"


def test_shared_log_dir_keeps_posix_paths_posix():
    assert (
        _shared_log_dir("/var/lib/healer/apps/erp/releases/20260930")
        == "/var/lib/healer/apps/erp/shared/logs"
    )


def test_shared_log_dir_still_handles_windows_paths():
    assert _shared_log_dir(r"C:\ProgramData\Healer\apps\erp\releases\v1").replace("/", "\\") == (
        r"C:\ProgramData\Healer\apps\erp\shared\logs"
    )


def test_deploy_payload_uses_the_native_key_and_carries_secrets(monkeypatch):
    monkeypatch.setattr(
        deployment_service.secret_service,
        "get_secret_dict",
        lambda session, app_id: {"DB_PASSWORD": "s3cret"},
    )
    config = HealerYamlV1.model_validate(_config())
    application = SimpleNamespace(slug="native-linux-app", id="app-id")
    release = SimpleNamespace(ref="20260930")

    payload = _build_deploy_release_payload(None, application, release, config)

    assert payload["adapter"] == "linux-systemd"
    assert "windows" not in payload and "linux" not in payload
    assert payload["native"]["python_executable"] == "/usr/bin/python3"
    assert payload["native"]["wsgi_module"] == "erp.wsgi"
    assert payload["native"]["env"] == {
        "DB_PASSWORD": "s3cret",
        "DJANGO_SETTINGS_MODULE": "erp.settings.production",
    }
    assert payload["source"] == {"type": "folder", "location": "/srv/erp", "ref": None}


def test_start_payload_targets_the_posix_log_dir_and_binds_all_interfaces(monkeypatch):
    monkeypatch.setattr(
        deployment_service.secret_service, "get_secret_dict", lambda session, app_id: {"K": "v"}
    )
    config = HealerYamlV1.model_validate(_config())
    release = SimpleNamespace(
        release_dir="/var/lib/healer/apps/erp/releases/20260930",
        venv_python="/var/lib/healer/apps/erp/releases/20260930/.venv/bin/python",
    )
    instance = SimpleNamespace(service_name="healer-erp-9300", port=9300, application_id="app-id")

    payload = _build_start_instance_payload(None, release, instance, config)

    assert payload["adapter"] == "linux-systemd"
    assert payload["wsgi_module"] == "erp.wsgi"
    assert payload["venv_python"].endswith("/.venv/bin/python")
    assert payload["host"] == "0.0.0.0"
    assert payload["log_dir"] == "/var/lib/healer/apps/erp/shared/logs"
    assert payload["env"] == {"K": "v", "DJANGO_SETTINGS_MODULE": "erp.settings.production"}
    assert payload["port"] == 9300
