import Link from "next/link";
import { cookies } from "next/headers";
import { PlusIcon } from "@radix-ui/react-icons";
import { Can } from "@/components/Can";
import { EmptyState, PageHeader, StatStrip } from "@/components/PageHeader";
import { ServersDataTable } from "@/components/ServersDataTable";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import type { Server } from "@/lib/types";

async function getServers(): Promise<Server[] | null> {
  const cookieHeader = cookies().toString();
  try {
    const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/servers`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      cache: "no-store",
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export default async function ServersPage() {
  const servers = await getServers();
  const online = servers?.filter((s) => s.online).length ?? 0;
  const addButton = (
    <Can permission="manage_servers">
      <Link className="healer-primary-button" href="/servers/new">
        <PlusIcon width={14} height={14} aria-hidden="true" /> Add Server
      </Link>
    </Can>
  );

  return (
    <div>
      <PageHeader
        title="Servers"
        description="Register Windows and Linux servers for Sentrix to manage."
        actions={addButton}
      />

      {servers === null ? (
        <div className="healer-error">
          Could not reach the Control Plane — servers are unavailable right now.
        </div>
      ) : servers.length === 0 ? (
        <EmptyState
          title="No servers registered yet."
          text="Add a server, then install the Sentrix agent on it using the one-time enrollment token."
          action={addButton}
        />
      ) : (
        <>
          <StatStrip
            stats={[
              { label: "Total", value: servers.length },
              { label: "Online", value: online, tone: "success" },
              {
                label: "Offline",
                value: servers.length - online,
                tone: servers.length - online > 0 ? "error" : undefined,
              },
              { label: "Windows", value: servers.filter((s) => s.os === "windows").length },
              { label: "Linux", value: servers.filter((s) => s.os === "linux").length },
            ]}
          />
          <ServersDataTable servers={servers} />
        </>
      )}
    </div>
  );
}
