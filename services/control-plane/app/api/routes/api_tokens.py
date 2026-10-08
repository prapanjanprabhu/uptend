import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, get_session_user, verify_csrf
from app.db.models.api_token import ApiToken
from app.db.models.user import User
from app.db.session import get_db
from app.domain.permissions import KNOWN_PERMISSIONS, has_permission
from app.repositories.user_repository import UserRepository
from app.schemas.tokens import ApiTokenCreatedOut, ApiTokenCreateRequest, ApiTokenOut
from app.services import audit_service, token_service
from app.services.token_service import TokenError

router = APIRouter(prefix="/api-tokens", tags=["api-tokens"])

_ERRORS = {
    "no_scopes": "choose at least one permission for the token",
    "too_many_tokens": "too many active tokens — revoke one first",
}


def _out(row: ApiToken, owner: str | None) -> ApiTokenOut:
    return ApiTokenOut(
        id=row.id,
        name=row.name,
        prefix=row.prefix,
        scopes=list(row.scopes),
        owner_username=owner,
        created_at=row.created_at,
        expires_at=row.expires_at,
        last_used_at=row.last_used_at,
        revoked_at=row.revoked_at,
    )


def _owner_names(db: Session, rows: list[ApiToken]) -> dict[uuid.UUID, str]:
    ids = {r.user_id for r in rows}
    if not ids:
        return {}
    return dict(db.execute(select(User.id, User.username).where(User.id.in_(ids))).all())


@router.get("/scopes", response_model=list[str])
def available_scopes(current_user: CurrentUser = Depends(get_session_user)) -> list[str]:
    """The permissions this user can give a token — never more than they have."""
    return sorted(s for s in KNOWN_PERMISSIONS if has_permission(set(current_user.roles), s))


@router.get("", response_model=list[ApiTokenOut])
def list_tokens(
    current_user: CurrentUser = Depends(get_session_user), db: Session = Depends(get_db)
) -> list[ApiTokenOut]:
    """Your own tokens; an Administrator sees everyone's."""
    is_admin = has_permission(set(current_user.roles), "manage_users")
    rows = token_service.list_tokens(db, user_id=None if is_admin else current_user.id)
    names = _owner_names(db, rows)
    return [_out(r, names.get(r.user_id)) for r in rows]


@router.post(
    "",
    response_model=ApiTokenCreatedOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(verify_csrf)],
)
def create_token(
    payload: ApiTokenCreateRequest,
    current_user: CurrentUser = Depends(get_session_user),
    db: Session = Depends(get_db),
) -> ApiTokenCreatedOut:
    user = UserRepository(db).get(current_user.id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid or expired session")
    try:
        raw, row = token_service.create_token(
            db,
            user,
            name=payload.name,
            scopes=payload.scopes,
            expires_in_days=payload.expires_in_days,
        )
    except TokenError as exc:
        code = str(exc)
        if code.startswith("unknown_scope:"):
            detail = f"unknown permission {code.split(':', 1)[1]!r}"
        elif code.startswith("scope_not_allowed:"):
            detail = f"you do not have the {code.split(':', 1)[1]!r} permission yourself"
        else:
            detail = _ERRORS.get(code, code)
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=detail) from exc
    audit_service.record(
        db,
        actor_id=user.id,
        action="api_token.created",
        target_type="api_token",
        target_id=str(row.id),
        detail={"name": row.name, "scopes": list(row.scopes)},
    )
    out = _out(row, user.username)
    return ApiTokenCreatedOut(**out.model_dump(), token=raw)


@router.delete(
    "/{token_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(verify_csrf)]
)
def revoke_token(
    token_id: uuid.UUID,
    current_user: CurrentUser = Depends(get_session_user),
    db: Session = Depends(get_db),
) -> None:
    row = db.get(ApiToken, token_id)
    is_admin = has_permission(set(current_user.roles), "manage_users")
    if row is None or (row.user_id != current_user.id and not is_admin):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="token not found")
    token_service.revoke(db, token_id)
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="api_token.revoked",
        target_type="api_token",
        target_id=str(token_id),
        detail={"name": row.name},
    )
