from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    healer_env: str = "development"
    # Postgres-backed transports (Kombu's built-in SQLAlchemy broker, Celery's
    # built-in DB result backend) — no Redis dependency anywhere in the stack.
    celery_broker_url: str = "sqla+postgresql://healer:changeme@localhost:5432/healer"
    celery_result_backend: str = "db+postgresql://healer:changeme@localhost:5432/healer"


settings = Settings()
