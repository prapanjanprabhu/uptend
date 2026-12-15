from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.db.session import get_db
from app.domain import licensing
from app.domain.licensing import LicenseError, LicenseStatus
from app.schemas.license import LicenseActivateRequest, LicenseOut
from app.services import license_service

# The licence covers the whole installation, every organisation included, so
# only the platform operator's Administrators see or change it.
router = APIRouter(prefix="/license", tags=["license"])


def _license_out(db: Session, license_status: LicenseStatus) -> LicenseOut:
    license = license_status.license
    return LicenseOut(
        state=license_status.state,
        edition=license_status.edition,
        max_servers=license_status.max_servers,
        servers_in_use=license_service.servers_in_use(db),
        free_server_limit=licensing.FREE_SERVER_LIMIT,
        license_id=license.license_id if license else None,
        customer=license.customer if license else None,
        issued_on=license.issued_on if license else None,
        expires_on=license.expires_on if license else None,
        problem=license_status.problem,
    )


@router.get("", response_model=LicenseOut)
def get_license(
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("manage_license")),
) -> LicenseOut:
    return _license_out(db, license_service.current_status(db))


@router.put("", response_model=LicenseOut)
def activate_license(
    payload: LicenseActivateRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_license")),
    _csrf: None = Depends(verify_csrf),
) -> LicenseOut:
    try:
        license_status = license_service.activate(db, payload.key, actor_id=current_user.id)
    except LicenseError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return _license_out(db, license_status)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def remove_license(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_license")),
    _csrf: None = Depends(verify_csrf),
) -> Response:
    license_service.remove(db, actor_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
