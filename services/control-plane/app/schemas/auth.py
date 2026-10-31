import uuid

from pydantic import BaseModel, Field

# Deliberately simple: one @, no spaces, a dot in the domain.
EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
USERNAME_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._-]{2,149}$"


class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=150, pattern=USERNAME_PATTERN)
    email: str = Field(min_length=3, max_length=254, pattern=EMAIL_PATTERN)
    password: str = Field(min_length=8, max_length=200)
    organisation_name: str = Field(min_length=2, max_length=150)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=150)
    password: str = Field(min_length=1, max_length=200)


class UserOut(BaseModel):
    id: uuid.UUID
    username: str
    roles: list[str]
    mfa_enabled: bool = False
    mfa_setup_required: bool = False
    email: str | None = None
    organisation_id: uuid.UUID | None = None
    organisation_name: str | None = None
    # True for platform staff, who see every organisation's data.
    is_platform: bool = True


class MessageResponse(BaseModel):
    message: str


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=8, max_length=200)


class LoginOut(BaseModel):
    """Result of the password step. With a second factor enrolled, no session
    exists yet: `mfa_required` is true and `mfa_token` is exchanged at
    `/auth/mfa/verify`."""

    id: uuid.UUID | None = None
    username: str | None = None
    roles: list[str] = []
    mfa_required: bool = False
    mfa_token: str | None = None
    mfa_setup_required: bool = False


class MfaVerifyRequest(BaseModel):
    mfa_token: str = Field(min_length=1, max_length=2000)
    code: str = Field(min_length=6, max_length=32)


class MfaCodeRequest(BaseModel):
    code: str = Field(min_length=6, max_length=32)


class MfaPasswordCodeRequest(BaseModel):
    password: str = Field(min_length=1, max_length=200)
    code: str = Field(min_length=6, max_length=32)


class MfaSetupOut(BaseModel):
    secret: str
    otpauth_uri: str


class MfaRecoveryCodesOut(BaseModel):
    recovery_codes: list[str]


class MfaStatusOut(BaseModel):
    enabled: bool
    setup_required: bool
    recovery_codes_remaining: int
