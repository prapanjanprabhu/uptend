"""Recovery playbook: restart → replace → (optionally) propose a rollback for approval."""

import asyncio
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.db.models.application import Instance, Release
from app.db.models.approval import ApprovalRequest
from app.db.models.enums import InstanceStatus
from app.db.models.health import HealthCheck
from app.schemas.healer_yaml import RecoveryConfig
from app.services import release_service, self_healing_service
from tests.factories import make_release
from tests.test_self_healing_service import _failed, _gateway_mock, _setup, _succeeded


def _heal(db_session, monkeypatch, application, instance, health_check, *, submit, health):
    async def fake_submit(*a, **k):
        return submit()

    monkeypatch.setattr(
        self_healing_service.command_service, "submit_command_and_wait", fake_submit
    )
    results = iter(health)
    monkeypatch.setattr(
        self_healing_service.health_check_service,
        "wait_until_healthy",
        lambda *a, **k: next(results),
    )
    asyncio.run(
        self_healing_service.handle_unhealthy_instance(
            db_session, application, instance, health_check
        )
    )


def _earlier_release(db_session, application, failing_release, **overrides):
    """A release that built successfully before the one that is now failing."""
    release = make_release(
        db_session,
        application=application,
        ref="earlier",
        release_dir="C:\\ProgramData\\Healer\\apps\\x\\releases\\19990101000000",
        venv_python="C:\\ProgramData\\Healer\\apps\\x\\releases\\19990101000000\\.venv\\python.exe",
        **overrides,
    )
    release.created_at = failing_release.created_at - timedelta(days=1)
    db_session.flush()
    return release


# --- config -----------------------------------------------------------------------


def test_recovery_defaults_match_the_old_behaviour():
    config = RecoveryConfig()
    assert config.max_restart_attempts == 3 and config.restart_cooldown_seconds == 30
    assert config.replace_failed_instances is True and config.rollback == "off"


def test_recovery_settings_reach_the_health_check_row(client, db_session):
    from tests.support.auth import login_as
    from tests.support.csrf import csrf_headers
    from tests.test_applications import _config_for, _register_server

    server_id = _register_server(client, db_session)
    login_as(client, db_session, role="Operator", username="operator-recovery")
    config = _config_for(
        server_id,
        recovery={
            "max_restart_attempts": 5,
            "restart_cooldown_seconds": 90,
            "replace_failed_instances": False,
            "rollback": "propose",
        },
    )
    created = client.post("/applications", json=config, headers=csrf_headers(client))
    assert created.status_code == 201, created.text
    health_check = db_session.scalars(
        select(HealthCheck).where(HealthCheck.application_id == created.json()["id"])
    ).one()
    assert health_check.max_restart_attempts == 5
    assert health_check.restart_cooldown_seconds == 90
    assert health_check.replace_enabled is False
    assert health_check.rollback_mode == "propose"


# --- the ladder ---------------------------------------------------------------------


def test_with_replacement_off_a_failed_restart_gives_up_without_a_new_instance(
    db_session, monkeypatch
):
    application, instance, health_check = _setup(db_session)
    health_check.replace_enabled = False
    db_session.flush()
    _gateway_mock(monkeypatch)
    _heal(
        db_session,
        monkeypatch,
        application,
        instance,
        health_check,
        submit=lambda: _succeeded({"ok": True}),
        health=[False],
    )

    db_session.refresh(instance)
    assert instance.status.value == "failed"
    others = db_session.scalars(
        select(Instance).where(
            Instance.application_id == application.id, Instance.id != instance.id
        )
    ).all()
    assert others == []
    assert "replacing instances is turned off" in instance.failure_reason


def test_giving_up_proposes_a_rollback_when_the_playbook_says_so(db_session, monkeypatch):
    application, instance, health_check = _setup(db_session)
    health_check.rollback_mode = "propose"
    db_session.flush()
    failing = db_session.get(Release, instance.release_id)
    earlier = _earlier_release(db_session, application, failing)
    _gateway_mock(monkeypatch)
    _heal(
        db_session,
        monkeypatch,
        application,
        instance,
        health_check,
        submit=lambda: _failed("boom"),
        health=[],
    )

    proposal = db_session.scalars(
        select(ApprovalRequest).where(ApprovalRequest.application_id == application.id)
    ).one()
    assert proposal.action == "rollback" and proposal.origin == "self_healing"
    assert proposal.status == "pending" and proposal.requested_by is None
    assert proposal.payload == {"release_id": str(earlier.id)}
    assert proposal.incident_id is not None
    assert earlier.ref in proposal.reason


def test_nothing_is_proposed_when_the_playbook_is_off(db_session, monkeypatch):
    application, instance, health_check = _setup(db_session)
    failing = db_session.get(Release, instance.release_id)
    _earlier_release(db_session, application, failing)
    _gateway_mock(monkeypatch)
    _heal(
        db_session,
        monkeypatch,
        application,
        instance,
        health_check,
        submit=lambda: _failed("boom"),
        health=[],
    )
    assert db_session.scalars(select(ApprovalRequest)).all() == []


def test_no_proposal_when_there_is_no_earlier_release_to_go_back_to(db_session, monkeypatch):
    application, instance, health_check = _setup(db_session)
    health_check.rollback_mode = "propose"
    db_session.flush()
    _gateway_mock(monkeypatch)
    _heal(
        db_session,
        monkeypatch,
        application,
        instance,
        health_check,
        submit=lambda: _failed("boom"),
        health=[],
    )
    assert db_session.scalars(select(ApprovalRequest)).all() == []
    from app.db.models.incident import Incident
    from app.services import incident_service

    incident = db_session.scalars(
        select(Incident).where(Incident.application_id == application.id)
    ).one()
    events = [e.event_type for e in incident_service.get_with_events(db_session, incident.id)[1]]
    assert "rollback_unavailable" in events


def test_only_one_rollback_proposal_waits_at_a_time(db_session, monkeypatch):
    application, instance, health_check = _setup(db_session)
    health_check.rollback_mode = "propose"
    instance.status = InstanceStatus.UNHEALTHY
    db_session.flush()
    failing = db_session.get(Release, instance.release_id)
    _earlier_release(db_session, application, failing)
    for _ in range(2):
        self_healing_service._give_up(
            db_session, application, instance, "it keeps failing", health_check
        )
    assert len(db_session.scalars(select(ApprovalRequest)).all()) == 1


# --- choosing what to roll back to ------------------------------------------------------


def test_rollback_target_skips_releases_that_never_built_or_were_pruned(db_session):
    application, instance, _ = _setup(db_session)
    failing = db_session.get(Release, instance.release_id)
    failing.created_at = datetime.now(UTC)
    good = _earlier_release(db_session, application, failing)
    good.created_at = failing.created_at - timedelta(days=3)
    broken = make_release(db_session, application=application, ref="never-built")  # no release_dir
    broken.created_at = failing.created_at - timedelta(days=1)
    db_session.flush()

    target = release_service.find_rollback_target(db_session, application, failing.id)
    assert target is not None and target.id == good.id
