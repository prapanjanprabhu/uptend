import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class JobOut(BaseModel):
    id: uuid.UUID
    name: str
    job_type: str
    application_id: uuid.UUID | None
    application_name: str | None
    params: dict
    cron: str
    timezone: str
    enabled: bool
    next_run_at: datetime | None
    upcoming: list[datetime]
    last_run_at: datetime | None
    last_status: str | None
    last_message: str | None


class JobCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    job_type: str = Field(min_length=1, max_length=30)
    application_id: uuid.UUID | None = None
    params: dict = Field(default_factory=dict)
    # Five fields: minute hour day-of-month month day-of-week, e.g. "30 2 * * mon-fri".
    cron: str = Field(min_length=1, max_length=100)
    timezone: str = Field(default="UTC", max_length=64)
    enabled: bool = True


class JobUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    params: dict | None = None
    cron: str | None = Field(default=None, min_length=1, max_length=100)
    timezone: str | None = Field(default=None, max_length=64)
    enabled: bool | None = None


class JobRunOut(BaseModel):
    id: uuid.UUID
    started_at: datetime
    finished_at: datetime | None
    status: str
    message: str | None
    result: dict | None
    triggered_by: str


class CronPreviewOut(BaseModel):
    valid: bool
    error: str | None = None
    next_runs: list[datetime] = []


class JobTypeOut(BaseModel):
    job_type: str
    label: str
    needs_application: bool
    description: str
    params: dict
