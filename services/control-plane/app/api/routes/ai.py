import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.db.models.ai_assistant import PROVIDERS, AiAnalysis
from app.db.models.incident import Incident
from app.db.session import get_db
from app.services import ai_service, approval_service, audit_service
from app.services.ai_service import AiError, AiNotConfigured

router = APIRouter(tags=["ai"])


class AiSettingsOut(BaseModel):
    enabled: bool
    provider: str
    providers: list[str]
    base_url: str | None
    model: str
    has_api_key: bool
    include_logs: bool
    max_log_lines: int
    updated_at: datetime | None


class AiSettingsUpdate(BaseModel):
    enabled: bool
    provider: str = Field(pattern="^(anthropic|openai_compatible)$")
    base_url: str | None = Field(default=None, max_length=500)
    model: str = Field(default="", max_length=120)
    # Leave empty to keep the key already stored.
    api_key: str | None = Field(default=None, max_length=500)
    include_logs: bool = True
    max_log_lines: int = Field(default=150, ge=10, le=500)


class AiTestOut(BaseModel):
    ok: bool
    reply: str | None = None
    error: str | None = None


class AnalysisOut(BaseModel):
    id: uuid.UUID
    incident_id: uuid.UUID
    created_at: datetime
    model: str
    provider: str
    summary: str
    likely_causes: list[dict]
    recommended_actions: list[dict]
    included_logs: bool
    input_tokens: int | None
    output_tokens: int | None


class ProposalRequest(BaseModel):
    index: int = Field(ge=0, le=10)


class ProposalOut(BaseModel):
    approval_id: uuid.UUID
    message: str


def _settings_out(db: Session) -> AiSettingsOut:
    s = ai_service.get_settings(db)
    return AiSettingsOut(
        enabled=s.enabled,
        provider=s.provider,
        providers=list(PROVIDERS),
        base_url=s.base_url,
        model=s.model,
        has_api_key=bool(s.api_key_encrypted),
        include_logs=s.include_logs,
        max_log_lines=s.max_log_lines,
        updated_at=s.updated_at,
    )


def _analysis_out(a: AiAnalysis) -> AnalysisOut:
    return AnalysisOut(
        id=a.id,
        incident_id=a.incident_id,
        created_at=a.created_at,
        model=a.model,
        provider=a.provider,
        summary=a.result.get("summary", ""),
        likely_causes=a.result.get("likely_causes", []),
        recommended_actions=a.result.get("recommended_actions", []),
        included_logs=a.included_logs,
        input_tokens=a.input_tokens,
        output_tokens=a.output_tokens,
    )


def _incident(db: Session, incident_id: uuid.UUID) -> Incident:
    incident = db.get(Incident, incident_id)
    if incident is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="incident not found")
    return incident


@router.get("/ai/settings", response_model=AiSettingsOut)
def get_ai_settings(
    db: Session = Depends(get_db), _user: CurrentUser = Depends(require_permission("view"))
) -> AiSettingsOut:
    return _settings_out(db)


@router.put("/ai/settings", response_model=AiSettingsOut, dependencies=[Depends(verify_csrf)])
def put_ai_settings(
    payload: AiSettingsUpdate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_ai")),
) -> AiSettingsOut:
    try:
        ai_service.update_settings(
            db,
            user_id=user.id,
            enabled=payload.enabled,
            provider=payload.provider,
            base_url=payload.base_url,
            model=payload.model,
            api_key=payload.api_key,
            include_logs=payload.include_logs,
            max_log_lines=payload.max_log_lines,
        )
    except AiError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=user.id,
        action="ai.settings_updated",
        target_type="ai_settings",
        target_id="1",
        detail={
            "enabled": payload.enabled,
            "provider": payload.provider,
            "model": payload.model,
            "include_logs": payload.include_logs,
            "key_changed": bool(payload.api_key),
        },
    )
    return _settings_out(db)


@router.delete(
    "/ai/settings/api-key",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(verify_csrf)],
)
def delete_ai_key(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_ai")),
) -> Response:
    ai_service.clear_api_key(db)
    audit_service.record(
        db, actor_id=user.id, action="ai.api_key_removed", target_type="ai_settings", target_id="1"
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/ai/settings/test", response_model=AiTestOut, dependencies=[Depends(verify_csrf)])
def test_ai_settings(
    db: Session = Depends(get_db), _user: CurrentUser = Depends(require_permission("manage_ai"))
) -> AiTestOut:
    try:
        return AiTestOut(ok=True, reply=ai_service.check_connection(db))
    except AiError as exc:
        return AiTestOut(ok=False, error=str(exc))


@router.get("/incidents/{incident_id}/ai-analyses", response_model=list[AnalysisOut])
def list_analyses(
    incident_id: uuid.UUID,
    db: Session = Depends(get_db),
    _user: CurrentUser = Depends(require_permission("view")),
) -> list[AnalysisOut]:
    _incident(db, incident_id)
    return [_analysis_out(a) for a in ai_service.list_analyses(db, incident_id)]


@router.post(
    "/incidents/{incident_id}/ai-analyses",
    response_model=AnalysisOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(verify_csrf)],
)
async def analyze(
    incident_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("incidents")),
) -> AnalysisOut:
    incident = _incident(db, incident_id)
    try:
        analysis = await ai_service.analyze_incident(db, incident, user.id)
    except AiNotConfigured as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except AiError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=user.id,
        action="ai.analysis_created",
        target_type="incident",
        target_id=str(incident.id),
        detail={
            "model": analysis.model,
            "input_tokens": analysis.input_tokens,
            "output_tokens": analysis.output_tokens,
            "included_logs": analysis.included_logs,
        },
    )
    return _analysis_out(analysis)


@router.post(
    "/incidents/{incident_id}/ai-analyses/{analysis_id}/proposals",
    response_model=ProposalOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(verify_csrf)],
)
def propose_from_analysis(
    incident_id: uuid.UUID,
    analysis_id: uuid.UUID,
    payload: ProposalRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("incidents")),
) -> ProposalOut:
    """Turn one suggestion into an approval request. Nothing runs until a person approves it."""
    incident = _incident(db, incident_id)
    analysis = db.get(AiAnalysis, analysis_id)
    if analysis is None or analysis.incident_id != incident.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="analysis not found")
    try:
        request = ai_service.create_proposal(db, incident, analysis, payload.index, user.id)
    except AiError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return ProposalOut(
        approval_id=request.id,
        message=f"{approval_service.describe(db, request)} is waiting for approval.",
    )
