import { Fragment } from "react";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { Can } from "@/components/Can";
import { DeployPanel } from "@/components/DeployPanel";
import { GatewayPanel } from "@/components/GatewayPanel";
import { InstanceTable } from "@/components/InstanceTable";
import { LogViewer } from "@/components/LogViewer";
import { PageHeader } from "@/components/PageHeader";
import { ReleasePanel } from "@/components/ReleasePanel";
import { ScalePanel } from "@/components/ScalePanel";
import { ValidatePanel } from "@/components/ValidatePanel";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import { AGENT_STATUS_LABEL, agentStatus } from "@/lib/agentStatus";
import { describeGitSource } from "@/lib/git";
import { describeDotnetRuntime } from "@/lib/dotnet";
import { describeNodeRuntime } from "@/lib/node";
import { describePython } from "@/lib/python";
import type { Application, SecretKey, Server } from "@/lib/types";

async function getApplication(id: string): Promise<Application | null> {
  const cookieHeader = cookies().toString();
  const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/applications/${id}`, {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`failed to load application: HTTP ${response.status}`);
  return response.json();
}

async function getServer(id: string): Promise<Server | null> {
  const cookieHeader = cookies().toString();
  const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/servers/${id}`, {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
    cache: "no-store",
  });
  if (!response.ok) return null;
  return response.json();
}

async function getSecrets(id: string): Promise<SecretKey[]> {
  const cookieHeader = cookies().toString();
  const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/applications/${id}/secrets`, {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
    cache: "no-store",
  });
  if (!response.ok) return [];
  return response.json();
}

export default async function ApplicationDetailPage({ params }: { params: { id: string } }) {
  const application = await getApplication(params.id);
  if (!application) notFound();
  const secrets = await getSecrets(params.id);
  const targetIds = application.config.server_ids?.length
    ? application.config.server_ids
    : application.server_id
      ? [application.server_id]
      : [];
  const servers = (await Promise.all(targetIds.map(getServer))).filter(
    (server): server is Server => server !== null,
  );

  const config = application.config;
  const native = config.windows ?? config.linux_systemd ?? null;

  return (
    <div>
      <PageHeader
        title={application.name}
        chip={<span className="uptend-badge">{application.adapter_type}</span>}
        description={`slug: ${application.slug}${config.domain?.hostname ? ` · ${config.domain.hostname}` : ""}${
          application.port_range_start
            ? ` · ports ${application.port_range_start}-${application.port_range_end}`
            : ""
        }`}
      />

      <div className="uptend-card" style={{ maxWidth: 640, marginBottom: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div className="uptend-card-title">Configuration</div>
          <Can permission="manage_applications">
            <a href={`/applications/${application.id}/edit`}>Edit</a>
          </Can>
        </div>
        {!config.source && !config.health ? (
          <p className="uptend-error" style={{ marginBottom: 0 }}>
            This application&apos;s stored configuration is missing or incomplete — re-save it
            through Create/Edit Application to restore it.
          </p>
        ) : (
          <dl className="uptend-definition-list">
            <dt>Target servers</dt>
            <dd>
              {servers.length
                ? servers.map((server) => {
                    const status = agentStatus(server.agent_version, server.online);
                    return (
                      <div key={server.id}>
                        <a href={`/servers/${server.id}`}>
                          {server.name} ({server.hostname})
                        </a>{" "}
                        <span
                          className={`uptend-badge ${status === "connected" ? "uptend-badge-ok" : "uptend-badge-warning"}`}
                          style={{ marginBottom: 0 }}
                        >
                          {AGENT_STATUS_LABEL[status]}
                        </span>
                      </div>
                    );
                  })
                : "none selected"}
            </dd>
            <dt>Source</dt>
            <dd>
              {config.source
                ? config.source.type === "git"
                  ? `Git: ${describeGitSource(config.source)}${
                      application.source_token_set ? " (access token saved)" : ""
                    }`
                  : `${config.source.type}: ${config.source.location}`
                : "not set"}
            </dd>
            {native && (native.runtime ?? "python") === "python" && (
              <>
                <dt>Python</dt>
                <dd>{describePython(native)}</dd>
                <dt>WSGI module</dt>
                <dd>{native.wsgi_module}</dd>
                <dt>Settings module</dt>
                <dd>{native.settings_module}</dd>
              </>
            )}
            {native &&
              (native.runtime === "node" || native.runtime === "static") &&
              describeNodeRuntime(native).map((row) => (
                <Fragment key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </Fragment>
              ))}
            {native?.runtime === "dotnet" &&
              describeDotnetRuntime(native).map((row) => (
                <Fragment key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </Fragment>
              ))}
            {config.linux && (
              <>
                <dt>Internal port</dt>
                <dd>{config.linux.internal_port}</dd>
              </>
            )}
            <dt>Health path</dt>
            <dd>{config.health?.path ?? "not set"}</dd>
            <dt>Replicas</dt>
            <dd>
              {application.min_replicas}–{application.max_replicas} allowed,{" "}
              {application.desired_replicas} desired · ports {application.port_range_start}-
              {application.port_range_end}
            </dd>
            {config.domain?.cert_path && (
              <>
                <dt>Certificate</dt>
                <dd>{config.domain.cert_path}</dd>
              </>
            )}
          </dl>
        )}
      </div>

      <ValidatePanel
        applicationId={application.id}
        secretNames={config.secrets ?? []}
        initialSecrets={secrets}
      />
      {application.active_release_id ? (
        <ReleasePanel applicationId={application.id} />
      ) : (
        <DeployPanel applicationId={application.id} />
      )}
      <ScalePanel
        applicationId={application.id}
        minReplicas={application.min_replicas}
        maxReplicas={application.max_replicas}
        initialDesiredReplicas={application.desired_replicas}
      />
      {config.domain?.hostname && (
        <GatewayPanel applicationId={application.id} hostname={config.domain.hostname} />
      )}
      <InstanceTable applicationId={application.id} />
      <LogViewer applicationId={application.id} />
    </div>
  );
}
