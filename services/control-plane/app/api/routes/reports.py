import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.tenancy import guard_application, guard_server
from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.db.models.server import Server
from app.db.session import get_db
from app.services import audit_service, reports_service

router = APIRouter(
    prefix="/reports",
    tags=["reports"],
    dependencies=[Depends(guard_application), Depends(guard_server)],
)

Days = Query(default=30, ge=1, le=365)


class ServerCostRequest(BaseModel):
    # None clears the cost.
    monthly_cost: float | None = Field(default=None, ge=0, le=100_000_000)
    currency: str = Field(default="USD", pattern="^[A-Za-z]{3}$")


@router.get("/summary")
def summary(
    days: int = Days,
    db: Session = Depends(get_db),
    _user: CurrentUser = Depends(require_permission("view")),
) -> dict:
    """Uptime and deployment failures for the last `days`."""
    return reports_service.summary(db, days, _user.organisation_id)


@router.get("/availability")
def availability(
    days: int = Days,
    application_id: uuid.UUID | None = None,
    db: Session = Depends(get_db),
    _user: CurrentUser = Depends(require_permission("view")),
) -> dict:
    data = reports_service.availability(db, days, application_id)
    if not _user.is_platform:
        from sqlalchemy import select

        from app.db.models.application import Application

        own = set(
            db.scalars(
                select(Application.id).where(Application.organisation_id == _user.organisation_id)
            ).all()
        )
        data = {app_id: entry for app_id, entry in data.items() if app_id in own}
    return {str(app_id): entry for app_id, entry in data.items()}


@router.get("/capacity")
def capacity(
    days: int = Query(default=30, ge=1, le=365),
    db: Session = Depends(get_db),
    _user: CurrentUser = Depends(require_permission("view")),
) -> list[dict]:
    return reports_service.capacity(db, days, _user.organisation_id)


@router.get("/costs")
def costs(
    db: Session = Depends(get_db), _user: CurrentUser = Depends(require_permission("view"))
) -> dict:
    return reports_service.costs(db, _user.organisation_id)


@router.put("/costs/servers/{server_id}", dependencies=[Depends(verify_csrf)])
def set_server_cost(
    server_id: uuid.UUID,
    payload: ServerCostRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_servers")),
) -> dict:
    server = db.get(Server, server_id)
    if server is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="server not found")
    reports_service.set_server_cost(db, server, payload.monthly_cost, payload.currency)
    audit_service.record(
        db,
        actor_id=user.id,
        action="server.cost_set",
        target_type="server",
        target_id=str(server.id),
        detail={"monthly_cost": payload.monthly_cost, "currency": payload.currency.upper()},
    )
    return {
        "server_id": str(server.id),
        "monthly_cost": payload.monthly_cost,
        "currency": payload.currency.upper(),
    }
