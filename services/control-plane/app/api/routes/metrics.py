import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.tenancy import guard_server
from app.api.deps import CurrentUser, require_permission
from app.db.models.metrics import MetricsSnapshot
from app.db.models.server import Server
from app.db.session import get_db
from app.repositories.server_repository import ServerRepository
from app.schemas.metrics import MetricsSnapshotOut, ServerMetricsOut
from app.services import metrics_service

router = APIRouter(
    prefix="/servers", tags=["metrics"], dependencies=[Depends(guard_server)]
)

# A separate prefix so "/servers/metrics" can never be read as "/servers/{server_id}".
fleet_router = APIRouter(prefix="/metrics", tags=["metrics"])


def _snapshot_out(r: MetricsSnapshot) -> MetricsSnapshotOut:
    return MetricsSnapshotOut(
        server_id=r.server_id,
        cpu_percent=float(r.cpu_percent),
        memory_percent=float(r.memory_percent),
        disk_percent=float(r.disk_percent),
        recorded_at=r.recorded_at,
    )


@router.get("/{server_id}/metrics", response_model=list[MetricsSnapshotOut])
def list_metrics(
    server_id: uuid.UUID,
    hours: int = Query(default=metrics_service.DEFAULT_HOURS, ge=1),
    limit: int = Query(default=metrics_service.DEFAULT_LIMIT, ge=1),
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> list[MetricsSnapshotOut]:
    """Recent CPU/RAM/disk snapshots for one server, oldest first — the
    dashboard's summary cards and sparkline charts. Bounded by
    metrics_service's own hard caps regardless of what's requested here.
    """
    if ServerRepository(db).get(server_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="server not found")
    rows = metrics_service.get_recent_metrics(db, server_id, hours=hours, limit=limit)
    return [_snapshot_out(r) for r in rows]


@fleet_router.get("/servers", response_model=list[ServerMetricsOut])
def list_fleet_metrics(
    hours: int = Query(default=metrics_service.DEFAULT_HOURS, ge=1),
    limit: int = Query(default=metrics_service.DEFAULT_LIMIT, ge=1),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("view")),
) -> list[ServerMetricsOut]:
    """Recent snapshots for every server the caller can see, in one request,
    so the dashboard's summary cards poll once instead of once per server."""
    query = select(Server.id).order_by(Server.created_at).limit(500)
    if not current_user.is_platform:
        query = query.where(Server.organisation_id == current_user.organisation_id)
    by_server = metrics_service.get_recent_metrics_for_servers(
        db, list(db.scalars(query).all()), hours=hours, limit=limit
    )
    return [
        ServerMetricsOut(server_id=server_id, snapshots=[_snapshot_out(r) for r in rows])
        for server_id, rows in by_server.items()
    ]
