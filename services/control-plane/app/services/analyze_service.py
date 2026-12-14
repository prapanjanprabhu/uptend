"""Application folder analysis, run on the target server by its Agent.

`analyze_folder` asks the Agent to inspect a source folder (names only — it
never returns .env values). `import_env_values` is the one path that moves
real values: it asks the Agent for exactly the chosen keys of the project's
.env, stores them encrypted as the application's secrets, and then wipes them
from the stored command result so no plaintext copy remains in the database.
"""

import secrets
import uuid

from sqlalchemy.orm import Session

from app.db.models.application import Application
from app.db.models.enums import AgentCommandType, AgentStatus
from app.repositories.agent_repository import AgentRepository
from app.schemas.uptend_yaml import SourceConfig, UptendYamlV1
from app.services import command_service, git_source_service, secret_service
from app.services.placement_service import GIT_SOURCE_FEATURE, target_server_ids


class AnalyzeError(Exception):
    """A user-facing reason the analysis could not run."""


async def _run_on_agent(
    session: Session,
    server_id: uuid.UUID,
    payload: dict,
    label: str,
    *,
    wait: float,
    feature: str | None = None,
):
    agent = AgentRepository(session).get_by_server_id(server_id)
    if agent is None:
        raise AnalyzeError("the selected server has no enrolled Agent yet")
    if agent.status != AgentStatus.CONNECTED:
        raise AnalyzeError("the selected server's Agent is not currently connected")
    if feature and feature not in ((agent.capabilities or {}).get("features") or []):
        raise AnalyzeError(
            "this server's Agent is too old to read a Git repository; re-run the install "
            "command on that server to update it"
        )
    # Older Agents cannot analyze: they reject the unknown command type.
    command = await command_service.submit_command_and_wait(
        session,
        agent,
        AgentCommandType.ANALYZE_APP,
        payload,
        f"{label}:{server_id}:{uuid.uuid4()}",
        ttl_seconds=int(wait) + 35,
        wait_seconds=wait,
    )
    git_source_service.scrub_token(session, command)
    if command.status.value not in ("succeeded", "failed"):
        raise AnalyzeError(
            f"the Agent did not answer in time (status: {command.status.value}) — try again"
        )
    if command.error:
        hint = ""
        if "unknown" in command.error.lower() or "not implemented" in command.error.lower():
            hint = " — this server's Agent is too old; re-run the install command to update it"
        raise AnalyzeError(f"{command.error}{hint}")
    return command


async def analyze_folder(session: Session, server_id: uuid.UUID, path: str) -> dict:
    command = await _run_on_agent(session, server_id, {"path": path}, "analyze-app", wait=25.0)
    return command.result or {}


async def analyze_git(
    session: Session, server_id: uuid.UUID, source: SourceConfig, token: str | None
) -> dict:
    """The Agent checks the repository out into a scratch folder, analyzes
    it and deletes it again."""
    command = await _run_on_agent(
        session,
        server_id,
        {"source": git_source_service.agent_source(source, token)},
        "analyze-git",
        wait=120.0,
        feature=GIT_SOURCE_FEATURE,
    )
    return command.result or {}


def _source_of(application: Application) -> tuple[uuid.UUID, str]:
    config = UptendYamlV1.model_validate(application.config)
    if config.source.type == "git":
        raise AnalyzeError(
            "importing values from a .env file works only for a folder on the server; "
            "add the values as secrets instead"
        )
    targets = target_server_ids(config)
    if not targets:
        raise AnalyzeError("the application has no target server")
    return targets[0], config.source.location


async def import_env_values(
    session: Session, application: Application, keys: list[str]
) -> tuple[list[str], list[str]]:
    """Returns (imported, missing). Values never leave this function except
    into the encrypted secret store."""
    server_id, path = _source_of(application)
    command = await _run_on_agent(
        session,
        server_id,
        {"path": path, "read_env_keys": keys},
        "read-env",
        wait=25.0,
    )
    result = command.result or {}
    values: dict[str, str] = result.get("values") or {}
    imported: list[str] = []
    for key in keys:
        if key in values:
            secret_service.set_secret(session, application.id, key, str(values[key]))
            imported.append(key)
    # Do not leave plaintext in the command log.
    command.result = {"values": {key: "[stored as a secret]" for key in imported}}
    session.flush()
    return imported, [k for k in keys if k not in imported]


def generate_secret_value() -> str:
    """A strong random value, like Django's get_random_secret_key()."""
    return secrets.token_urlsafe(50)
