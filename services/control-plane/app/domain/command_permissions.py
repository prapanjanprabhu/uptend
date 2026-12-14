from app.db.models.enums import AgentCommandType

# Which human permission (see app/domain/permissions.py) is required to
# submit each structured command type through POST /agents/{id}/commands.
# Administrator's "*" always passes; this only matters for the other roles.
#
# A raw command carries a payload the caller writes, so a command whose
# payload names a path or a program on the server needs more than "view".
# Viewers still get validation and logs through the application routes,
# which build those payloads from the saved application, not from the caller.
COMMAND_TYPE_PERMISSIONS: dict[AgentCommandType, str] = {
    AgentCommandType.INSPECT_HOST: "view",
    # Runs `<python_executable> --version` and checks paths, both taken from
    # the payload: in a raw command that is any program on the server, run by
    # the agent's account.
    AgentCommandType.VALIDATE_APP: "deploy",
    # Reveals a server's folder layout and the names of an app's secrets, so it
    # needs the same right as creating the application.
    AgentCommandType.ANALYZE_APP: "manage_applications",
    AgentCommandType.INSPECT_INSTANCE: "view",
    # Reads `<log_dir>/<service_name>.{out,err}.log` or any container's
    # logs, with log_dir and service_name taken from the payload.
    AgentCommandType.COLLECT_LOGS: "deploy",
    AgentCommandType.COLLECT_METRICS: "view",
    AgentCommandType.DEPLOY_RELEASE: "deploy",
    AgentCommandType.UPDATE_PROXY: "deploy",
    AgentCommandType.START_INSTANCE: "scale",
    AgentCommandType.STOP_INSTANCE: "stop",
    AgentCommandType.RESTART_INSTANCE: "restart",
    # Sends a GET to any local port and path named in the payload, so a raw
    # command could map what listens on the server; the status code is all it
    # reports back.
    AgentCommandType.CHECK_HEALTH: "deploy",
}


def permission_for(command_type: AgentCommandType) -> str:
    return COMMAND_TYPE_PERMISSIONS[command_type]
