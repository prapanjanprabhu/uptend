"""Multi-server placement and release paths must stay server-local."""

import uuid
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.schemas.healer_yaml import HealerYamlV1
from app.services.deployment_service import _build_start_instance_payload
from app.services.placement_service import (
    artifact_for,
    next_server_id,
    record_artifact,
    target_server_ids,
)


def _config(**extra):
    first, second = uuid.uuid4(), uuid.uuid4()
    data = {
        "version": 1,
        "name": "ERP",
        "adapter": "linux-systemd",
        "server_ids": [str(first), str(second)],
        "source": {"type": "folder", "location": "/srv/erp"},
        "linux_systemd": {
            "python_executable": "/usr/bin/python3",
            "wsgi_module": "erp.wsgi",
            "settings_module": "erp.settings",
        },
        "health": {"path": "/health/"},
        "ports": {"start": 9300, "end": 9301},
        "replicas": {"min": 1, "max": 4},
    }
    data.update(extra)
    return HealerYamlV1.model_validate(data)


def test_legacy_server_id_remains_a_one_server_configuration():
    server_id = uuid.uuid4()
    config = _config(server_ids=[], server_id=server_id, replicas={"min": 1, "max": 2})
    assert target_server_ids(config) == [server_id]


def test_duplicate_targets_and_mismatched_primary_are_rejected():
    server_id = uuid.uuid4()
    with pytest.raises(ValidationError, match="duplicates"):
        _config(server_ids=[server_id, server_id])
    with pytest.raises(ValidationError, match="first entry"):
        _config(server_id=uuid.uuid4())


def test_replicas_spread_across_hosts_and_capacity_is_per_host():
    config = _config()
    first, second = target_server_ids(config)
    placed = []
    for expected in (first, second, first, second):
        chosen = next_server_id(config, placed, port_capacity=2)
        assert chosen == expected
        placed.append(SimpleNamespace(server_id=chosen))
    with pytest.raises(ValueError, match="free replica slot"):
        next_server_id(config, placed, port_capacity=2)


def test_instance_payload_uses_its_own_servers_release_artifact(monkeypatch):
    from app.services import deployment_service

    config = _config()
    first, second = target_server_ids(config)
    release = SimpleNamespace(release_dir=None, venv_python=None, image_ref=None)
    for server_id, root in ((first, "/srv/a"), (second, "/srv/b")):
        record_artifact(
            release,
            server_id,
            {"release_dir": root, "venv_python": root + "/.venv/bin/python"},
            first,
        )
    monkeypatch.setattr(deployment_service.secret_service, "get_secret_dict", lambda *_: {})
    instance = SimpleNamespace(
        server_id=second, application_id=uuid.uuid4(), service_name="Healer-erp-9300", port=9300
    )
    payload = _build_start_instance_payload(None, release, instance, config)
    assert payload["release_dir"] == "/srv/b"
    assert payload["venv_python"] == "/srv/b/.venv/bin/python"
    assert artifact_for(release, first, first)["release_dir"] == "/srv/a"
