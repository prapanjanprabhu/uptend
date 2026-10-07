"""Audit log deletion: single, selected, date range and everything."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select

from app.db.models.audit import AuditLog
from app.services import audit_service
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers

DAY = timedelta(days=1)


def _entry(db_session, *, days_ago: int, action: str = "test.entry") -> AuditLog:
    entry = audit_service.record(
        db_session, actor_id=None, action=action, target_type="test", target_id="t"
    )
    entry.occurred_at = datetime.now(UTC) - days_ago * DAY
    db_session.commit()
    return entry


def _count(db_session, action: str = "test.entry") -> int:
    return db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == action)
    )


def test_deleting_needs_the_administrator_role(client, db_session):
    login_as(client, db_session, role="Operator", username="audit-del-op")
    entry = _entry(db_session, days_ago=1)
    response = client.delete(f"/audit-log/{entry.id}", headers=csrf_headers(client))
    assert response.status_code == 403
    assert _count(db_session) >= 1


def test_delete_one_entry_and_record_that_it_happened(client, db_session):
    login_as(client, db_session, role="Administrator", username="audit-del-1")
    entry = _entry(db_session, days_ago=1, action="test.single")
    response = client.delete(f"/audit-log/{entry.id}", headers=csrf_headers(client))
    assert response.status_code == 204
    assert _count(db_session, "test.single") == 0
    recorded = db_session.scalars(
        select(AuditLog).where(
            AuditLog.action == "audit.deleted", AuditLog.target_id == str(entry.id)
        )
    ).first()
    assert recorded is not None and recorded.detail["mode"] == "single"

    again = client.delete(f"/audit-log/{entry.id}", headers=csrf_headers(client))
    assert again.status_code == 404


def test_bulk_delete_selected_entries(client, db_session):
    login_as(client, db_session, role="Administrator", username="audit-del-2")
    keep = _entry(db_session, days_ago=1, action="test.bulk")
    gone = [_entry(db_session, days_ago=2, action="test.bulk") for _ in range(3)]
    response = client.post(
        "/audit-log/delete",
        json={"ids": [str(e.id) for e in gone]},
        headers=csrf_headers(client),
    )
    assert response.status_code == 200
    assert response.json() == {"deleted": 3}
    assert _count(db_session, "test.bulk") == 1
    assert db_session.get(AuditLog, keep.id) is not None


def test_delete_by_date_range_counts_first_and_only_removes_that_range(client, db_session):
    login_as(client, db_session, role="Administrator", username="audit-del-3")
    for days in (30, 20, 10, 2):
        _entry(db_session, days_ago=days, action="test.range")
    window = {
        "date_from": (datetime.now(UTC) - 25 * DAY).isoformat(),
        "date_to": (datetime.now(UTC) - 5 * DAY).isoformat(),
    }
    counted = client.post("/audit-log/count", json=window, headers=csrf_headers(client))
    assert counted.status_code == 200
    assert counted.json()["count"] == 2
    assert _count(db_session, "test.range") == 4  # counting deletes nothing

    deleted = client.post("/audit-log/delete", json=window, headers=csrf_headers(client))
    assert deleted.json() == {"deleted": 2}
    assert _count(db_session, "test.range") == 2


def test_delete_everything_needs_explicit_confirmation(client, db_session):
    login_as(client, db_session, role="Administrator", username="audit-del-4")
    _entry(db_session, days_ago=1, action="test.all")
    refused = client.post("/audit-log/delete", json={"all": True}, headers=csrf_headers(client))
    assert refused.status_code == 422
    assert _count(db_session, "test.all") == 1

    done = client.post(
        "/audit-log/delete", json={"all": True, "confirm": True}, headers=csrf_headers(client)
    )
    assert done.status_code == 200
    total = db_session.scalar(select(func.count()).select_from(AuditLog))
    # Only the single "audit.deleted" entry that records the wipe remains.
    assert total == 1
    remaining = db_session.scalars(select(AuditLog)).first()
    assert remaining.action == "audit.deleted" and remaining.detail["mode"] == "all"


def test_ambiguous_or_empty_selections_are_rejected(client, db_session):
    login_as(client, db_session, role="Administrator", username="audit-del-5")
    entry = _entry(db_session, days_ago=1, action="test.bad")
    headers = csrf_headers(client)
    for body in (
        {},
        {"ids": [str(entry.id)], "all": True, "confirm": True},
        {"ids": [str(entry.id)], "date_from": datetime.now(UTC).isoformat()},
        {
            "date_from": datetime.now(UTC).isoformat(),
            "date_to": (datetime.now(UTC) - DAY).isoformat(),
        },
    ):
        response = client.post("/audit-log/delete", json=body, headers=headers)
        assert response.status_code == 422, body
    assert _count(db_session, "test.bad") == 1
