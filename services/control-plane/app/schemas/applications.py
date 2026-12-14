import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.schemas.uptend_yaml import SourceConfig, UptendYamlV1


class ApplicationOut(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    adapter_type: str
    server_id: uuid.UUID | None
    config: dict
    port_range_start: int | None
    port_range_end: int | None
    min_replicas: int
    max_replicas: int
    desired_replicas: int
    active_release_id: uuid.UUID | None
    release_retention_count: int
    created_at: datetime
    updated_at: datetime
    # Whether a Git source has an access token stored. The token itself is
    # write-only (PUT /applications/{id}/source/token).
    source_token_set: bool = False

    @classmethod
    def from_model(cls, application, *, source_token_set: bool = False) -> "ApplicationOut":
        return cls(
            source_token_set=source_token_set,
            id=application.id,
            name=application.name,
            slug=application.slug,
            adapter_type=application.adapter_type.value,
            server_id=application.server_id,
            config=application.config or {},
            port_range_start=application.port_range_start,
            port_range_end=application.port_range_end,
            min_replicas=application.min_replicas,
            max_replicas=application.max_replicas,
            desired_replicas=application.desired_replicas,
            active_release_id=application.active_release_id,
            release_retention_count=application.release_retention_count,
            created_at=application.created_at,
            updated_at=application.updated_at,
        )


class ParseYamlRequest(BaseModel):
    yaml_text: str


class ParseErrorOut(BaseModel):
    field: str
    message: str


class ParseYamlResponse(BaseModel):
    ok: bool
    config: UptendYamlV1 | None = None
    errors: list[ParseErrorOut] = []


class ValidationIssueOut(BaseModel):
    field: str
    severity: str
    message: str


class ValidationResponse(BaseModel):
    ok: bool
    issues: list[ValidationIssueOut]


_ENV_NAME = r"^[A-Za-z_][A-Za-z0-9_]{0,127}$"


class SecretSetRequest(BaseModel):
    # Secrets become process environment variables, so the key must be a valid
    # variable name — the same rule the generate/import endpoints already use.
    key: Annotated[str, StringConstraints(pattern=_ENV_NAME)]
    value: str


class AnalyzeRequest(BaseModel):
    """Analyze a folder on the server (path) or a Git repository (git)."""

    server_id: uuid.UUID
    path: str | None = Field(default=None, min_length=1, max_length=1000)
    git: SourceConfig | None = None
    # For a repository not saved yet: its access token (write-only, never
    # stored by this call). Otherwise application_id names the application
    # whose stored token to use, for the same host only.
    token: str | None = Field(default=None, max_length=1000)
    application_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _one_source(self) -> "AnalyzeRequest":
        if (self.path is None) == (self.git is None):
            raise ValueError("give either a folder path or a git source")
        if self.git is not None and self.git.type != "git":
            raise ValueError("git.type must be 'git'")
        return self


class SourceTokenRequest(BaseModel):
    token: str = Field(min_length=1, max_length=1000)


class SecretNamesRequest(BaseModel):
    keys: list[Annotated[str, StringConstraints(pattern=_ENV_NAME)]] = Field(
        min_length=1, max_length=200
    )


class SecretGenerateRequest(BaseModel):
    key: Annotated[str, StringConstraints(pattern=_ENV_NAME)]


class SecretKeyOut(BaseModel):
    key: str
    created_at: datetime
    updated_at: datetime
