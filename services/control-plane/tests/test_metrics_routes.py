import uuid
from datetime import UTC, datetime, timedelta

from app.db.models.metrics import MetricsSnapshot
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers


def _register_server(client, db_session) -> str:
    login_as(
        client,
        db_session,
        role="Administrator",
        username=f"admin-metrics-{uuid.uuid4().hex[:6]}",
    )
    response = client.post(
        "/servers",
        json={
            "name": "metrics-target",
            "hostname": f"srv-{uuid.uuid4().hex[:8]}.internal",
            "os": "windows",
        },
        headers=csrf_headers(client),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_list_metrics_returns_recent_snapshots_oldest_first(client, db_session):
    server_id = _register_server(client, db_session)
    login_as(client, db_session, role="Viewer", username="viewer-metrics-1")

    now = datetime.now(UTC)
    db_session.add(
        MetricsSnapshot(
            server_id=uuid.UUID(server_id),
            cpu_percent=10.0,
            memory_percent=20.0,
            disk_percent=30.0,
            recorded_at=now,
        )
    )
    db_session.flush()

    response = client.get(f"/servers/{server_id}/metrics")
    assert response.status_code == 200, response.text
    body = response.json()
    assert len(body) == 1
    assert body[0]["cpu_percent"] == 10.0
    assert body[0]["server_id"] == server_id


def test_list_metrics_404s_for_unknown_server(client, db_session):
    login_as(client, db_session, role="Viewer", username="viewer-metrics-2")
    response = client.get(f"/servers/{uuid.uuid4()}/metrics")
    assert response.status_code == 404


def test_list_metrics_requires_authentication(client, db_session):
    response = client.get(f"/servers/{uuid.uuid4()}/metrics")
    assert response.status_code == 401


def test_fleet_metrics_returns_every_server_in_one_request(client, db_session):
    busy = uuid.UUID(_register_server(client, db_session))
    quiet = uuid.UUID(_register_server(client, db_session))
    login_as(client, db_session, role="Viewer", username="viewer-metrics-fleet")

    now = datetime.now(UTC)
    for minutes_ago, cpu in ((3, 30.0), (2, 20.0), (1, 10.0)):
        db_session.add(
            MetricsSnapshot(
                server_id=busy,
                cpu_percent=cpu,
                memory_percent=50.0,
                disk_percent=60.0,
                recorded_at=now - timedelta(minutes=minutes_ago),
            )
        )
    # Outside the 6-hour window, so not returned.
    db_session.add(
        MetricsSnapshot(
            server_id=quiet,
            cpu_percent=99.0,
            memory_percent=99.0,
            disk_percent=99.0,
            recorded_at=now - timedelta(hours=7),
        )
    )
    db_session.flush()

    response = client.get("/metrics/servers", params={"hours": 6, "limit": 2})
    assert response.status_code == 200, response.text
    by_server = {entry["server_id"]: entry["snapshots"] for entry in response.json()}
    # The newest two for the busy server, oldest first; the quiet one is listed but empty.
    assert [s["cpu_percent"] for s in by_server[str(busy)]] == [20.0, 10.0]
    assert by_server[str(quiet)] == []


def test_fleet_metrics_requires_authentication(client):
    assert client.get("/metrics/servers").status_code == 401
