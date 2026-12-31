"""Target selection and server-local release build state.

Instance ports are unique per server, and release paths/images are only
usable on the Agent that built them. Keep those two facts together here.
"""

import uuid
from collections import Counter

from app.schemas.uptend_yaml import UptendYamlV1

# Reported in agent.hello by Agents that deploy Node.js applications and
# static sites (agent/internal/protocol/protocol.go FeatureNodeRuntime), and
# by Agents that deploy .NET applications (FeatureDotnetRuntime).
NODE_RUNTIME_FEATURE = "node_runtime"
DOTNET_RUNTIME_FEATURE = "dotnet_runtime"

_RUNTIME_FEATURES = {
    "node": NODE_RUNTIME_FEATURE,
    "static": NODE_RUNTIME_FEATURE,
    "dotnet": DOTNET_RUNTIME_FEATURE,
}
_RUNTIME_DESCRIPTIONS = {
    "node": "Node.js applications or static sites",
    "static": "Node.js applications or static sites",
    "dotnet": ".NET applications",
}


def native_runtime(config: UptendYamlV1) -> str | None:
    """python / node / static / dotnet for a native adapter; None for Docker."""
    section = config.windows or config.linux_systemd
    return section.runtime if section is not None else None


def agent_runs_runtime(agent, runtime: str | None) -> bool:
    """Whether this Agent can deploy the runtime. Every Agent runs Python
    and Docker applications; the other runtimes need a newer one."""
    feature = _RUNTIME_FEATURES.get(runtime or "")
    if feature is None:
        return True
    return feature in ((agent.capabilities or {}).get("features") or [])


def runtime_unsupported(server_id, runtime: str | None = None) -> str:
    what = _RUNTIME_DESCRIPTIONS.get(runtime or "", "Node.js applications or static sites")
    return (
        f"the Agent on target server {server_id} is too old to deploy {what}; "
        "re-run the install command on that server to update it"
    )


# Reported by Agents that deploy, validate and analyze a Git repository
# (agent/internal/protocol/protocol.go FeatureGitSource).
GIT_SOURCE_FEATURE = "git_source"


def agent_reads_source(agent, config: UptendYamlV1) -> bool:
    """Whether this Agent can build from the config's source: older Agents
    only read a folder on the server."""
    if config.source.type != "git":
        return True
    return GIT_SOURCE_FEATURE in ((agent.capabilities or {}).get("features") or [])


def git_source_unsupported(server_id) -> str:
    return (
        f"the Agent on target server {server_id} is too old to deploy from a Git repository; "
        "re-run the install command on that server to update it"
    )


def agent_unsupported(agent, config: UptendYamlV1, server_id) -> str | None:
    """Why this Agent cannot build the application, or None."""
    runtime = native_runtime(config)
    if not agent_runs_runtime(agent, runtime):
        return runtime_unsupported(server_id, runtime)
    if not agent_reads_source(agent, config):
        return git_source_unsupported(server_id)
    return None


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


def artifact_ready(artifact: dict, adapter: str, runtime: str | None = "python") -> bool:
    """Whether a server still holds a build of this release that the
    current configuration can start. A build records the runtime it was
    made for (builds from before Node.js support are Python ones), so a
    Python release is never started as a Node.js one or the other way."""
    if adapter == "linux-docker":
        return bool(artifact.get("image_ref"))
    runtime = runtime or "python"
    if (artifact.get("runtime") or "python") != runtime or not artifact.get("release_dir"):
        return False
    if runtime == "python":
        return bool(artifact.get("venv_python"))
    if runtime == "node":
        return bool(artifact.get("node_executable"))
    if runtime == "dotnet":
        # dotnet_executable is empty for a self-contained build.
        return bool(artifact.get("dotnet_entry"))
    return True


def record_artifact(
    release,
    server_id: uuid.UUID,
    result: dict,
    primary_server_id: uuid.UUID | None,
    runtime: str | None = None,
) -> None:
    artifact = {
        key: result.get(key)
        for key in (
            "release_dir",
            "venv_python",
            "node_executable",
            "dotnet_executable",
            "dotnet_entry",
            "image_ref",
        )
    }
    artifact["runtime"] = runtime
    release.server_artifacts = {
        **(getattr(release, "server_artifacts", None) or {}),
        str(server_id): artifact,
    }
    if server_id == primary_server_id:
        release.release_dir = artifact["release_dir"]
        release.venv_python = artifact["venv_python"]
        release.image_ref = artifact["image_ref"]
