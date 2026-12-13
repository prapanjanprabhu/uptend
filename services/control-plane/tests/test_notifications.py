from datetime import UTC, datetime

from app.db.models.notification import Notification
from tests.factories import make_user
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers


def test_list_notifications_returns_broadcast_and_own(client, db_session):
    user = login_as(client, db_session, role="Administrator", username="admin-notif")
    other_user = make_user(db_session, username="other-notif")
    db_session.add(
        Notification(user_id=None, notification_type="self_healing_gave_up", message="broadcast")
    )
    db_session.add(
        Notification(user_id=user.id, notification_type="self_healing_gave_up", message="mine")
    )
    db_session.add(
        Notification(
            user_id=other_user.id,
            notification_type="self_healing_gave_up",
            message="someone else's",
        )
    )
    db_session.commit()

    response = client.get("/notifications")
    assert response.status_code == 200
    messages = {n["message"] for n in response.json()}
    # A subset check, not exact-set equality: this shared dev database also
    # carries real broadcast notifications from live-verification sessions
    # in earlier phases, which an Administrator's own listing legitimately
    # includes too. What matters here is that this test's own broadcast and
    # own-user notifications are visible, and another user's is not.
    assert {"broadcast", "mine"} <= messages
    assert "someone else's" not in messages


def test_mark_notification_read(client, db_session):
    user = login_as(client, db_session, role="Operator", username="operator-notif")
    notification = Notification(
        user_id=user.id, notification_type="self_healing_gave_up", message="mine"
    )
    db_session.add(notification)
    db_session.commit()

    response = client.post(f"/notifications/{notification.id}/read", headers=csrf_headers(client))
    assert response.status_code == 204
    assert notification.read_at is not None


def test_cannot_mark_someone_elses_notification_read(client, db_session):
    login_as(client, db_session, role="Operator", username="operator-notif-2")
    other_user = make_user(db_session, username="other-notif-2")
    notification = Notification(
        user_id=other_user.id,
        notification_type="self_healing_gave_up",
        message="not yours",
    )
    db_session.add(notification)
    db_session.commit()

    response = client.post(f"/notifications/{notification.id}/read", headers=csrf_headers(client))
    assert response.status_code == 404


def test_notification_stats_count_own_and_broadcast_beyond_the_list_cap(client, db_session):
    user = login_as(client, db_session, role="Administrator", username="admin-notif-stats")
    other_user = make_user(db_session, username="other-notif-stats")
    before = client.get("/notifications/stats").json()

    for i in range(120):
        db_session.add(
            Notification(
                user_id=user.id,
                notification_type="self_healing_gave_up",
                message=f"mine {i}",
                read_at=datetime.now(UTC) if i < 20 else None,
            )
        )
    db_session.add(
        Notification(user_id=None, notification_type="self_healing_gave_up", message="broadcast")
    )
    db_session.add(
        Notification(
            user_id=other_user.id, notification_type="self_healing_gave_up", message="not mine"
        )
    )
    db_session.commit()

    response = client.get("/notifications/stats")
    assert response.status_code == 200
    after = response.json()
    # 120 own + 1 broadcast; another user's notification is not counted.
    assert after["total"] - before["total"] == 121
    assert after["unread"] - before["unread"] == 101
    assert len(client.get("/notifications").json()) == 100


def test_notification_stats_requires_sign_in(client):
    assert client.get("/notifications/stats").status_code == 401
