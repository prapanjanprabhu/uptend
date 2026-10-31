import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.auth import EMAIL_PATTERN


class UserSummaryOut(BaseModel):
    id: uuid.UUID
    username: str
    roles: list[str]
    is_active: bool
    created_at: datetime
    mfa_enabled: bool = False
    email: str | None = None
    organisation_name: str | None = None


class CreateUserRequest(BaseModel):
    username: str = Field(min_length=1, max_length=150)
    email: str | None = Field(default=None, max_length=254, pattern=EMAIL_PATTERN)
    password: str = Field(min_length=8, max_length=200)
    roles: list[str] = Field(min_length=1)


class SetUserRolesRequest(BaseModel):
    roles: list[str] = Field(min_length=1)
