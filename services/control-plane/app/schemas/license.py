from datetime import date

from pydantic import BaseModel, Field


class LicenseActivateRequest(BaseModel):
    key: str = Field(min_length=1, max_length=4096)


class LicenseOut(BaseModel):
    # community: no key; active: a valid key in force; expired / invalid: a key
    # is stored but gives nothing, so the Community limit applies.
    state: str
    edition: str
    max_servers: int
    servers_in_use: int
    free_server_limit: int
    license_id: str | None = None
    customer: str | None = None
    issued_on: date | None = None
    expires_on: date | None = None
    problem: str | None = None
