import asyncio
import threading
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from types import SimpleNamespace

import pytest

from app.db.models.agent import AgentCommand, AgentCommandEvent
from app.db.models.application import Application, Instance
from app.db.models.enums import (
    AgentCommandStatus,
    AgentCommandType,
    HealthCheckType,
    InstanceStatus,
)
from app.db.models.health import HealthCheck, HealthCheckResult
from app.db.models.server import Server
from app.services import agent_service, health_check_service
from tests.factories import make_agent, make_application, make_server


class _Handler(BaseHTTPRequestHandler):
    status_code = 200

    def do_GET(self):  # noqa: N802 - required name by BaseHTTPRequestHandler
        self.send_response(self.status_code)
        self.end_headers()

    def log_message(self, format, *args):  # noqa: A002 - silence test server logging
        pass


@pytest.fixture()
def real_http_server():
    server = HTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        thread.join(timeout=5)


def test_check_instance_once_reports_healthy_for_a_real_2xx_response(real_http_server):
    _Handler.status_code = 200
    port = real_http_server.server_address[1]

    healthy, detail, response_time_ms = health_check_service.check_instance_once(
        "127.0.0.1", port, "/", timeout_seconds=2.0
    )

    assert healthy is True
    assert detail == "HTTP 200"
    assert response_time_ms is not None and response_time_ms >= 0


def test_check_instance_once_reports_unhealthy_for_a_real_5xx_response(real_http_server):
    _Handler.status_code = 503
    port = real_http_server.server_address[1]

    healthy, detail, _ = health_check_service.check_instance_once(
        "127.0.0.1", port, "/", timeout_seconds=2.0
    )

    assert healthy is False
    assert detail == "HTTP 503"


def test_check_instance_once_reports_unhealthy_when_nothing_is_listening():
    healthy, detail, response_time_ms = health_check_service.check_instance_once(
        "127.0.0.1", 1, "/", timeout_seconds=1.0
    )
    assert healthy is False
    assert response_time_ms is None
    assert detail


def _instance(
    session, application: Application, *, port: int = 9034, hostname: str = "127.0.0.1"
) -> Instance:
    server = make_server(session, hostname=hostname)
    instance = Instance(
        application_id=application.id,
        server_id=server.id,
        port=port,
        status=InstanceStatus.STARTING,
        service_name=f"Uptend-{application.slug}-{port}",
    )
    session.add(instance)
    session.flush()
    return instance


def _health_check(session, application: Application, **overrides) -> HealthCheck:
    defaults = dict(
        application_id=application.id,
        check_type=HealthCheckType.HTTP,
        path="/",
        interval_seconds=0,
        timeout_seconds=2,
        healthy_threshold=2,
        unhealthy_threshold=2,
    )
    defaults.update(overrides)
    check = HealthCheck(**defaults)
    session.add(check)
    session.flush()
    return check


def test_wait_until_healthy_returns_true_and_records_results_for_a_real_healthy_server(
    db_session, real_http_server
):
    _Handler.status_code = 200
    port = real_http_server.server_address[1]
    application = make_application(db_session)
    health_check = _health_check(db_session, application)
    instance = _instance(db_session, application)

    result = asyncio.run(
        health_check_service.wait_until_healthy(
            db_session,
            health_check,
            instance.id,
            server=db_session.get(Server, instance.server_id),
            port=port,
        )
    )

    assert result is True
    results = (
        db_session.query(HealthCheckResult)
        .filter(HealthCheckResult.instance_id == instance.id)
        .order_by(HealthCheckResult.checked_at)
        .all()
    )
    assert len(results) == 2  # healthy_threshold consecutive successes, no more
    assert all(r.healthy for r in results)
    assert all(r.response_time_ms is not None for r in results)


def test_wait_until_healthy_returns_false_when_nothing_is_listening(db_session):
    application = make_application(db_session)
    health_check = _health_check(
        db_session, application, unhealthy_threshold=2, healthy_threshold=2
    )
    instance = _instance(db_session, application)

    result = asyncio.run(
        health_check_service.wait_until_healthy(
            db_session,
            health_check,
            instance.id,
            server=db_session.get(Server, instance.server_id),
            port=1,
        )
    )

    assert result is False
    results = (
        db_session.query(HealthCheckResult)
        .filter(HealthCheckResult.instance_id == instance.id)
        .all()
    )
    assert len(results) == 2  # unhealthy_threshold consecutive failures, no more
    assert all(not r.healthy for r in results)
    assert all(r.consecutive_failures == i + 1 for i, r in enumerate(results))


# --- Checks run by the agent ---------------------------------------------


@pytest.fixture()
def agent_answers(monkeypatch):
    """Marks every agent as connected and answers check_health commands with
    `answer["command"]`, recording what was sent."""
    sent = []
    answer = {
        "command": SimpleNamespace(
            status=AgentCommandStatus.SUCCEEDED,
            result={
                "healthy": True,
                "detail": "HTTP 200",
                "status_code": 200,
                "response_time_ms": 7,
            },
            error=None,
        )
    }

    async def fake_submit(session, agent, command_type, payload, idempotency_key, **kwargs):
        sent.append({"type": command_type, "payload": payload, "key": idempotency_key, **kwargs})
        return answer["command"]

    monkeypatch.setattr(
        health_check_service.command_service, "submit_command_and_wait", fake_submit
    )
    monkeypatch.setattr(health_check_service.connection_manager, "is_connected", lambda _id: True)
    return SimpleNamespace(sent=sent, answer=answer)


def _server_with_agent(session, *, features, hostname="app-01.example.internal"):
    server = make_server(session, hostname=hostname)
    make_agent(session, server, capabilities={"os": "linux", "features": features})
    return server


def test_an_agent_with_check_health_runs_the_check_on_its_own_server(db_session, agent_answers):
    server = _server_with_agent(db_session, features=["check_health"])

    outcome = asyncio.run(
        health_check_service.check_instance(
            db_session, server, 9034, "/health/", 5, 200, instance_id=None
        )
    )

    assert outcome == (True, "HTTP 200", 7)
    [command] = agent_answers.sent
    assert command["type"] == AgentCommandType.CHECK_HEALTH
    assert command["payload"] == {
        "port": 9034,
        "path": "/health/",
        "timeout_seconds": 5,
        "expected_status": 200,
        "host_header": "app-01.example.internal:9034",
    }
    assert command["key"].startswith("check-health:")


def test_each_agent_check_is_a_new_command(db_session, agent_answers):
    server = _server_with_agent(db_session, features=["check_health"])
    for _ in range(2):
        asyncio.run(health_check_service.check_instance(db_session, server, 9034, "/", 5))
    keys = [command["key"] for command in agent_answers.sent]
    assert len(set(keys)) == 2


def test_an_agent_reporting_unhealthy_is_unhealthy(db_session, agent_answers):
    server = _server_with_agent(db_session, features=["check_health"])
    agent_answers.answer["command"] = SimpleNamespace(
        status=AgentCommandStatus.SUCCEEDED,
        result={
            "healthy": False,
            "detail": "dial tcp 127.0.0.1:9034: connect: connection refused",
            "status_code": None,
            "response_time_ms": None,
        },
        error=None,
    )

    outcome = asyncio.run(health_check_service.check_instance(db_session, server, 9034, "/", 5))

    assert outcome == (False, "dial tcp 127.0.0.1:9034: connect: connection refused", None)


def test_an_agent_that_cannot_run_the_check_counts_as_unhealthy(db_session, agent_answers):
    server = _server_with_agent(db_session, features=["check_health"])
    agent_answers.answer["command"] = SimpleNamespace(
        status=AgentCommandStatus.FAILED, result=None, error="check_health port 0 is out of range"
    )
    healthy, detail, _ = asyncio.run(
        health_check_service.check_instance(db_session, server, 9034, "/", 5)
    )
    assert healthy is False
    assert "port 0 is out of range" in detail


@pytest.mark.parametrize("status", [AgentCommandStatus.SENT, AgentCommandStatus.TIMED_OUT])
def test_an_agent_that_does_not_answer_in_time_gives_no_answer(db_session, agent_answers, status):
    server = _server_with_agent(db_session, features=["check_health"])
    agent_answers.answer["command"] = SimpleNamespace(status=status, result=None, error=None)

    outcome = asyncio.run(health_check_service.check_instance(db_session, server, 9034, "/", 5))

    assert outcome is None


def test_an_offline_agent_gives_no_answer_instead_of_unhealthy(
    db_session, agent_answers, monkeypatch
):
    server = _server_with_agent(db_session, features=["check_health"])
    monkeypatch.setattr(health_check_service.connection_manager, "is_connected", lambda _id: False)

    outcome = asyncio.run(health_check_service.check_instance(db_session, server, 9034, "/", 5))

    assert outcome is None
    assert agent_answers.sent == []


def test_an_older_agent_is_checked_from_the_control_plane(
    db_session, agent_answers, real_http_server
):
    _Handler.status_code = 200
    port = real_http_server.server_address[1]
    server = _server_with_agent(db_session, features=[], hostname="127.0.0.1")

    outcome = asyncio.run(health_check_service.check_instance(db_session, server, port, "/", 2))

    assert outcome is not None and outcome[0] is True
    assert agent_answers.sent == []


def test_wait_until_healthy_counts_an_offline_agent_as_a_failed_attempt(
    db_session, agent_answers, monkeypatch
):
    monkeypatch.setattr(health_check_service.connection_manager, "is_connected", lambda _id: False)
    application = make_application(db_session)
    health_check = _health_check(db_session, application, unhealthy_threshold=2)
    server = _server_with_agent(db_session, features=["check_health"])
    instance = Instance(
        application_id=application.id,
        server_id=server.id,
        port=9034,
        status=InstanceStatus.STARTING,
        service_name=f"Uptend-{application.slug}-9034",
    )
    db_session.add(instance)
    db_session.flush()

    result = asyncio.run(
        health_check_service.wait_until_healthy(
            db_session, health_check, instance.id, server=server, port=9034
        )
    )

    assert result is False
    details = [
        r.detail
        for r in db_session.query(HealthCheckResult).filter(
            HealthCheckResult.instance_id == instance.id
        )
    ]
    assert details == ["the server's agent is not connected or did not answer"] * 2


@pytest.mark.parametrize(
    ("hostname", "expected"),
    [
        ("app-01.example.internal", "app-01.example.internal:9034"),
        ("10.0.0.5", "10.0.0.5:9034"),
        ("fd00::5", "[fd00::5]:9034"),
        ("bad host", None),
        ("", None),
    ],
)
def test_host_header_matches_what_the_control_plane_used_to_send(hostname, expected):
    assert health_check_service._host_header(hostname, 9034) == expected


def test_hello_records_the_agents_features(db_session):
    agent = make_agent(db_session)
    agent_service.apply_hello(
        db_session,
        agent,
        {
            "agent_version": "1.0.0",
            "os": "windows",
            "arch": "amd64",
            "adapters": ["windows-waitress-service"],
            "features": ["check_health"],
        },
    )
    assert health_check_service.agent_runs_health_checks(agent) is True

    agent_service.apply_hello(
        db_session, agent, {"agent_version": "1.0.0", "os": "windows", "arch": "amd64"}
    )
    assert health_check_service.agent_runs_health_checks(agent) is False


def test_old_check_health_commands_are_pruned_with_their_events(db_session):
    agent = make_agent(db_session)
    now = datetime.now(UTC)

    def command(command_type, age):
        row = AgentCommand(
            agent_id=agent.id,
            command_type=command_type,
            payload={},
            idempotency_key=f"{command_type.value}-{age}",
            status=AgentCommandStatus.SUCCEEDED,
        )
        db_session.add(row)
        db_session.flush()
        row.created_at = now - age
        db_session.add(
            AgentCommandEvent(
                command_id=row.id, status=AgentCommandStatus.SUCCEEDED, occurred_at=now
            )
        )
        db_session.flush()
        return row

    old_probe = command(AgentCommandType.CHECK_HEALTH, timedelta(hours=2))
    new_probe = command(AgentCommandType.CHECK_HEALTH, timedelta(minutes=5))
    old_deploy = command(AgentCommandType.DEPLOY_RELEASE, timedelta(days=3))
    old_probe_id = old_probe.id

    deleted = health_check_service.prune_health_check_commands(db_session, now=now)
    db_session.expire_all()

    assert deleted == 1
    remaining = {row.id for row in db_session.query(AgentCommand)}
    assert old_probe_id not in remaining
    assert {new_probe.id, old_deploy.id} <= remaining
    assert (
        db_session.query(AgentCommandEvent)
        .filter(AgentCommandEvent.command_id == old_probe_id)
        .count()
        == 0
    )
