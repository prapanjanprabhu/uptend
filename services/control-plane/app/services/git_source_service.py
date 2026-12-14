"""Git sources: the encrypted access token, and the `source` object Agents
are sent.

The token is write-only, like an application secret (secret_service): it is
set and cleared through the API, only ever reported as present or not,
decrypted only to go into an Agent command payload, and masked in every
command the API returns (app/schemas/commands.py). It belongs to the
repository's host: saving the source with an address on another host (or
switching away from Git) clears it, so a changed address can never be used
to collect a token meant for the old one.
"""

import re
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.secret_crypto import decrypt_secret, encrypt_secret
from app.db.models.application import Source
from app.db.models.enums import SourceType
from app.schemas.uptend_yaml import SourceConfig, git_origin, git_url_problem

MAX_TOKEN_LENGTH = 1000
FULL_COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")


class GitSourceError(Exception):
    """A user-facing reason the token cannot be stored."""


def source_of(session: Session, application_id: uuid.UUID) -> Source | None:
    return session.scalars(select(Source).where(Source.application_id == application_id)).first()


def check_token(token: str) -> str:
    token = token.strip()
    if not token:
        raise GitSourceError("the access token must not be empty")
    if len(token) > MAX_TOKEN_LENGTH or any(c in token for c in "\0\r\n"):
        raise GitSourceError(
            f"the access token must be a single line of at most {MAX_TOKEN_LENGTH} characters"
        )
    return token


def set_token(session: Session, application_id: uuid.UUID, token: str) -> None:
    token = check_token(token)
    source = source_of(session, application_id)
    if source is None or source.source_type != SourceType.GIT:
        raise GitSourceError(
            "an access token is only for an application whose source is a Git repository"
        )
    problem = git_url_problem(source.location, has_token=True)
    if problem:
        raise GitSourceError(problem)
    source.encrypted_token = encrypt_secret(token)
    session.flush()


def clear_token(session: Session, application_id: uuid.UUID) -> bool:
    source = source_of(session, application_id)
    if source is None or source.encrypted_token is None:
        return False
    source.encrypted_token = None
    session.flush()
    return True


def token_for(session: Session, application_id: uuid.UUID) -> str | None:
    """The decrypted token, for an Agent payload only — never an API response."""
    source = source_of(session, application_id)
    if source is None or source.source_type != SourceType.GIT or not source.encrypted_token:
        return None
    return decrypt_secret(source.encrypted_token)


def applications_with_tokens(session: Session, application_ids: list[uuid.UUID]) -> set:
    if not application_ids:
        return set()
    stmt = select(Source.application_id).where(
        Source.application_id.in_(application_ids), Source.encrypted_token.is_not(None)
    )
    return set(session.scalars(stmt).all())


def forget_token_if_moved(source: Source, new_type: SourceType, new_location: str) -> bool:
    """Called before a source row takes a new type/location: drops the token
    when it would otherwise be sent somewhere it was not saved for. Returns
    whether it was dropped."""
    if source.encrypted_token is None or source.location is None:
        return False
    if (
        new_type != SourceType.GIT
        or git_origin(source.location) != git_origin(new_location)
        or git_url_problem(new_location, has_token=True) is not None
    ):
        source.encrypted_token = None
        return True
    return False


def agent_source(source: SourceConfig, token: str | None, commit: str | None = None) -> dict:
    """The `source` object of a deploy_release / validate_app / analyze_app
    payload. `commit` pins a release's build to the commit it was first
    built from (Release.source_commit)."""
    payload: dict = {"type": source.type, "location": source.location, "ref": source.ref}
    if source.type == "git":
        payload["username"] = source.username or ""
        payload["subdirectory"] = source.subdirectory or ""
        if token:
            payload["token"] = token
        if commit:
            payload["commit"] = commit
    return payload


_FINISHED = ("succeeded", "failed", "timed_out", "expired")


def scrub_token(session: Session, command) -> None:
    """Masks the token in a finished command's stored payload: once the
    Agent has answered, the command log keeps no plaintext copy. A command
    still in flight keeps it, since it may yet be delivered."""
    if command is None or command.status.value not in _FINISHED:
        return
    source = (getattr(command, "payload", None) or {}).get("source")
    if isinstance(source, dict) and source.get("token"):
        command.payload = {**command.payload, "source": {**source, "token": "[REDACTED]"}}
        session.flush()


def built_commit(result: dict | None) -> str | None:
    """The commit a deploy_release result says it checked out, if valid."""
    commit = str((result or {}).get("source_commit") or "").lower()
    return commit if FULL_COMMIT_RE.fullmatch(commit) else None
