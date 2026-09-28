export type AgentStatus = "not_installed" | "disconnected" | "connected";

export function agentStatus(agentVersion: string | null, online: boolean): AgentStatus {
  if (!agentVersion) return "not_installed";
  return online ? "connected" : "disconnected";
}

export const AGENT_STATUS_LABEL: Record<AgentStatus, string> = {
  not_installed: "No agent",
  disconnected: "Disconnected",
  connected: "Connected",
};
