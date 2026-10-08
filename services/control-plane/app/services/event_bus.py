"""A tiny in-process event bus for operational events.

Services announce what happened ("incident.opened", "approval.requested",
"job.failed") without knowing who cares. The notification dispatcher, and
anything else that reacts to operations, subscribes once at startup. Handlers
run synchronously in the caller's session/transaction and must never raise:
a broken subscriber is logged and skipped, never allowed to break the
operation that announced the event.
"""

import logging
from collections.abc import Callable
from typing import Any

from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

Handler = Callable[[Session, str, dict[str, Any]], None]

_handlers: list[Handler] = []


def subscribe(handler: Handler) -> None:
    if handler not in _handlers:
        _handlers.append(handler)


def unsubscribe(handler: Handler) -> None:
    if handler in _handlers:
        _handlers.remove(handler)


def emit(session: Session, event: str, payload: dict[str, Any]) -> None:
    for handler in list(_handlers):
        try:
            handler(session, event, payload)
        except Exception:  # noqa: BLE001 - a subscriber must never break the publisher
            logger.exception("event handler %r failed for %s", handler, event)
