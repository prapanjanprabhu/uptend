"""Tenant isolation helpers.

Every customer organisation sees only its own servers, applications and
everything hanging off them. Platform staff (users with no organisation) see
everything. The router-level guards below are attached to each router whose
paths carry an application, server or deployment id, so a customer who guesses
or copies another organisation's id gets the same 404 as for an id that does
not exist.
"""

import uuid

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, get_current_user
from app.db.models.agent import Agent
from app.db.models.application import Application
from app.db.models.deployment import Deployment
from app.db.models.server import Server
from app.db.session import get_db


def visible_to(user: CurrentUser, organisation_id: uuid.UUID | None) -> bool:
    """Whether `user` may see a row owned by `organisation_id`."""
    return user.is_platform or organisation_id == user.organisation_id


def guard_application(
    request: Request,
    application_id: uuid.UUID | None = None,
    db: Session = Depends(get_db),
) -> None:
    if application_id is None:
        return  # not a per-record route (a list, or an unauthenticated one like /agents/enroll)
    user = get_current_user(request, db)
    if user.is_platform:
        return
    application = db.get(Application, application_id)
    if application is None or not visible_to(user, application.organisation_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")


def guard_server(
    request: Request,
    server_id: uuid.UUID | None = None,
    db: Session = Depends(get_db),
) -> None:
    if server_id is None:
        return  # not a per-record route (a list, or an unauthenticated one like /agents/enroll)
    user = get_current_user(request, db)
    if user.is_platform:
        return
    server = db.get(Server, server_id)
    if server is None or not visible_to(user, server.organisation_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="server not found")


def guard_agent(
    request: Request,
    agent_id: uuid.UUID | None = None,
    db: Session = Depends(get_db),
) -> None:
    if agent_id is None:
        return  # not a per-record route (a list, or an unauthenticated one like /agents/enroll)
    user = get_current_user(request, db)
    if user.is_platform:
        return
    agent = db.get(Agent, agent_id)
    server = db.get(Server, agent.server_id) if agent else None
    if server is None or not visible_to(user, server.organisation_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="agent not found")


def guard_deployment(
    request: Request,
    deployment_id: uuid.UUID | None = None,
    db: Session = Depends(get_db),
) -> None:
    if deployment_id is None:
        return  # not a per-record route (a list, or an unauthenticated one like /agents/enroll)
    user = get_current_user(request, db)
    if user.is_platform:
        return
    deployment = db.get(Deployment, deployment_id)
    application = db.get(Application, deployment.application_id) if deployment else None
    if application is None or not visible_to(user, application.organisation_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="deployment not found")
