"""Uptend-managed Python: an application names a Python version and the Agent
installs it (agent/internal/dispatcher/managed_python.go), instead of the
application pointing at an interpreter already on the server.
"""

from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.domain.app_validation import _build_validate_app_payload
from app.domain.uptend_yaml import UptendYamlParseError, parse_uptend_yaml
from app.schemas.uptend_yaml import (
    END_OF_LIFE_PYTHON_VERSIONS,
    MANAGED_PYTHON_VERSIONS,
    UptendYamlV1,
    WindowsAdapterConfig,
)
from app.services import deployment_service
from app.services.deployment_service import _build_deploy_release_payload

YAML = """
version: 1
name: erp
adapter: windows-waitress-service
source:
  type: folder
  location: C:\\apps\\erp
windows:
  PYTHON_LINE
  wsgi_module: erp.wsgi
  settings_module: erp.settings
health:
  path: /health/
ports:
  start: 9034
  end: 9039
"""


def _yaml(python_line: str) -> str:
    return YAML.replace("PYTHON_LINE", python_line)


def _runtime(**python) -> dict:
    return {"wsgi_module": "erp.wsgi", "settings_module": "erp.settings", **python}


def test_offered_versions_are_ordered_and_end_of_life_ones_are_among_them():
    assert MANAGED_PYTHON_VERSIONS == ("3.9", "3.10", "3.11", "3.12", "3.13", "3.14", "3.15")
    assert set(END_OF_LIFE_PYTHON_VERSIONS) <= set(MANAGED_PYTHON_VERSIONS)


def test_an_application_can_ask_for_an_uptend_managed_python():
    config = parse_uptend_yaml(_yaml('python_version: "3.11"'))
    assert config.windows.python_version == "3.11"
    assert config.windows.python_executable is None


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("python_version: 3.10", "3.10"),
        ("python_version: 3.9", "3.9"),
        ("python_version: 3.12", "3.12"),
    ],
)
def test_an_unquoted_yaml_version_is_read_as_the_version_meant(line, expected):
    # YAML reads `3.10` as the number 3.1; it must still mean Python 3.10.
    assert parse_uptend_yaml(_yaml(line)).windows.python_version == expected


def test_a_version_uptend_does_not_offer_is_refused_with_the_choices():
    with pytest.raises(UptendYamlParseError) as exc_info:
        parse_uptend_yaml(_yaml('python_version: "2.7"'))
    message = str(exc_info.value)
    assert "2.7 is not offered" in message
    assert "3.9, 3.10, 3.11, 3.12, 3.13, 3.14, 3.15" in message


def test_the_existing_python_path_still_works():
    config = WindowsAdapterConfig.model_validate(
        _runtime(python_executable='"C:\\Python312\\python.exe"')
    )
    assert config.python_executable == "C:\\Python312\\python.exe"
    assert config.python_version is None


def test_exactly_one_python_must_be_chosen():
    with pytest.raises(ValidationError, match="not both"):
        WindowsAdapterConfig.model_validate(
            _runtime(python_version="3.12", python_executable="/usr/bin/python3")
        )
    for nothing in ({}, {"python_version": "", "python_executable": ""}, {"python_version": None}):
        with pytest.raises(ValidationError, match="choose a Python"):
            WindowsAdapterConfig.model_validate(_runtime(**nothing))


def test_an_empty_path_next_to_a_version_counts_as_no_path():
    # The dashboard form clears the field it does not use to "".
    config = WindowsAdapterConfig.model_validate(
        _runtime(python_version="3.13", python_executable="")
    )
    assert config.python_version == "3.13" and config.python_executable is None


def _native_config() -> UptendYamlV1:
    return UptendYamlV1.model_validate(
        {
            "version": 1,
            "name": "Native",
            "adapter": "linux-systemd",
            "source": {"type": "folder", "location": "/srv/erp"},
            "linux_systemd": _runtime(python_version="3.10"),
            "health": {"path": "/health/"},
            "ports": {"start": 9300, "end": 9305},
        }
    )


def test_the_deploy_payload_carries_the_version_to_the_agent(monkeypatch):
    monkeypatch.setattr(
        deployment_service.secret_service, "get_secret_dict", lambda session, app_id: {}
    )
    payload = _build_deploy_release_payload(
        None,
        SimpleNamespace(slug="native", id="app-id"),
        SimpleNamespace(ref="1"),
        _native_config(),
    )
    assert payload["native"]["python_version"] == "3.10"
    assert payload["native"]["python_executable"] is None


def test_the_validate_payload_carries_the_version_to_the_agent():
    payload = _build_validate_app_payload(_native_config())
    assert payload["native"]["python_version"] == "3.10"
