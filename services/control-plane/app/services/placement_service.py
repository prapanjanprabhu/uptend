"""Target selection and server-local release build state.

Instance ports are unique per server, and release paths/images are only
usable on the Agent that built them. Keep those two facts together here.
"""

import uuid
from collections import Counter

from app.schemas.uptend_yaml import UptendYamlV1


def target_server_ids(config: UptendYamlV1) -> list[uuid.UUID]:
    return list(config.server_ids or ([config.server_id] if config.server_id else []))


def next_server_id(config: UptendYamlV1, instances: list, port_capacity: int) -> uuid.UUID:
    """Place the next replica on the least-used eligible server."""
    targets = target_server_ids(config)
    counts = Counter(i.server_id for i in instances)
    for server_id in sorted(targets, key=lambda sid: (counts[sid], targets.index(sid))):
        if counts[server_id] < port_capacity:
            return server_id
    raise ValueError("no target server has a free replica slot in the configured port range")


def artifact_for(release, server_id: uuid.UUID, primary_server_id: uuid.UUID | None) -> dict:
    artifacts = getattr(release, "server_artifacts", None) or {}
    if str(server_id) in artifacts:
        return artifacts[str(server_id)]
    if server_id == primary_server_id:
        return {
            "release_dir": getattr(release, "release_dir", None),
            "venv_python": getattr(release, "venv_python", None),
            "image_ref": getattr(release, "image_ref", None),
        }
    return {}


def artifact_ready(artifact: dict, adapter: str) -> bool:
    if adapter == "linux-docker":
        return bool(artifact.get("image_ref"))
    return bool(artifact.get("release_dir") and artifact.get("venv_python"))


def record_artifact(
    release, server_id: uuid.UUID, result: dict, primary_server_id: uuid.UUID | None
) -> None:
    artifact = {key: result.get(key) for key in ("release_dir", "venv_python", "image_ref")}
    release.server_artifacts = {
        **(getattr(release, "server_artifacts", None) or {}),
        str(server_id): artifact,
    }
    if server_id == primary_server_id:
        release.release_dir = artifact["release_dir"]
        release.venv_python = artifact["venv_python"]
        release.image_ref = artifact["image_ref"]
