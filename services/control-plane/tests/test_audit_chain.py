"""The audit log is a hash chain: edits and removals are detectable."""

from datetime import UTC, datetime

from sqlalchemy import text

from app.db import audit_chain
from app.db.models.audit import AuditLog
from app.services import audit_service
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers


def _record(db_session, action: str, **detail):
    entry = audit_service.record(
        db_session,
        actor_id=None,
        action=action,
        target_type="t",
        target_id="1",
        detail=detail or None,
    )
    db_session.flush()
    return entry


def test_new_entries_are_linked_to_the_previous_one(db_session):
    first = _record(db_session, "a.one")
    second = _record(db_session, "a.two", note="x")
    db_session.refresh(first)
    db_session.refresh(second)

    assert first.entry_hash and len(first.entry_hash) == 64
    assert second.prev_hash == first.entry_hash
    assert audit_chain.head_hash(db_session) == second.entry_hash


def test_several_entries_in_one_flush_chain_in_order(db_session):
    entries = [
        audit_service.record(
            db_session, actor_id=None, action=f"batch.{i}", target_type="t", target_id=str(i)
        )
        for i in range(4)
    ]
    db_session.flush()
    for earlier, later in zip(entries, entries[1:], strict=False):
        db_session.refresh(earlier)
        db_session.refresh(later)
        assert later.prev_hash == earlier.entry_hash


def test_an_untouched_log_verifies(db_session):
    _record(db_session, "a.one")
    _record(db_session, "a.two", n=2)
    report = audit_chain.verify_chain(db_session)
    assert report.ok and report.checked >= 2 and report.head_hash


def test_editing_an_entry_is_detected(db_session):
    _record(db_session, "a.one")
    victim = _record(db_session, "a.two")
    _record(db_session, "a.three")
    db_session.execute(
        text("UPDATE audit_logs SET action = 'tampered' WHERE id = :id"), {"id": victim.id}
    )
    db_session.expire_all()

    report = audit_chain.verify_chain(db_session)
    assert not report.ok
    assert report.problem["id"] == str(victim.id)
    assert "modified" in report.problem["reason"]


def test_removing_an_entry_is_detected(db_session):
    _record(db_session, "a.one")
    middle = _record(db_session, "a.two")
    after = _record(db_session, "a.three")
    db_session.execute(text("DELETE FROM audit_logs WHERE id = :id"), {"id": middle.id})
    db_session.expire_all()

    report = audit_chain.verify_chain(db_session)
    assert not report.ok
    assert report.problem["id"] == str(after.id)


def test_hash_does_not_depend_on_the_database_timezone(db_session):
    entry = _record(db_session, "a.tz")
    db_session.execute(text("SET LOCAL TIME ZONE 'Asia/Kolkata'"))
    db_session.expire_all()
    assert audit_chain.verify_chain(db_session).ok
    reloaded = db_session.get(AuditLog, entry.id)
    assert reloaded.occurred_at.astimezone(UTC) <= datetime.now(UTC)


def test_authorized_deletion_keeps_the_chain_valid(db_session):
    _record(db_session, "a.one")
    middle = _record(db_session, "a.two")
    _record(db_session, "a.three")

    deleted = audit_service.delete_matching(
        db_session, ids=[middle.id], date_from=None, date_to=None, delete_all=False, confirm=False
    )
    assert deleted == 1
    assert audit_chain.verify_chain(db_session).ok

    _record(db_session, "audit.deleted")
    assert audit_chain.verify_chain(db_session).ok


def test_verify_endpoint_requires_an_administrator_and_reports_the_head(client, db_session):
    login_as(client, db_session, role="Operator")
    assert client.get("/audit-log/verify").status_code == 403

    login_as(client, db_session, role="Administrator")
    body = client.get("/audit-log/verify").json()
    assert body["ok"] is True and body["checked"] >= 1 and len(body["head_hash"]) == 64

    deleted = client.post(
        "/audit-log/delete", json={"all": True, "confirm": True}, headers=csrf_headers(client)
    )
    assert deleted.status_code == 200
    assert client.get("/audit-log/verify").json()["ok"] is True
