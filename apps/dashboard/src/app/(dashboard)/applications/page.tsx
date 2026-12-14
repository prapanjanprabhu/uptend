import Link from "next/link";
import { cookies } from "next/headers";
import { PlusIcon } from "@radix-ui/react-icons";
import { ApplicationsDataTable } from "@/components/ApplicationsDataTable";
import { Can } from "@/components/Can";
import { EmptyState, PageHeader, StatStrip } from "@/components/PageHeader";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import type { Application } from "@/lib/types";

async function getApplications(): Promise<Application[] | null> {
  const cookieHeader = cookies().toString();
  try {
    const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/applications`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      cache: "no-store",
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export default async function ApplicationsPage() {
  const applications = await getApplications();
  const addButton = (
    <Can permission="manage_applications">
      <Link className="uptend-primary-button" href="/applications/new">
        <PlusIcon width={14} height={14} aria-hidden="true" /> Add Application
      </Link>
    </Can>
  );
  const unreleased = applications?.filter((a) => !a.active_release_id).length ?? 0;

  return (
    <div>
      <PageHeader
        title="Applications"
        description="Connect an existing application folder, Git repository, Dockerfile, or image."
        actions={addButton}
      />

      {applications === null ? (
        <div className="uptend-error">
          Could not reach the Control Plane — applications are unavailable right now.
        </div>
      ) : applications.length === 0 ? (
        <EmptyState
          title="No applications yet."
          text="Connect a folder or repository and Uptend will validate, deploy and heal it."
          action={addButton}
        />
      ) : (
        <>
          <StatStrip
            stats={[
              { label: "Applications", value: applications.length },
              {
                label: "With a domain",
                value: applications.filter((a) => a.config.domain?.hostname).length,
              },
              {
                label: "Desired instances",
                value: applications.reduce((n, a) => n + a.desired_replicas, 0),
                tone: "success",
              },
              {
                label: "Not yet released",
                value: unreleased,
                tone: unreleased > 0 ? "warning" : undefined,
              },
            ]}
          />
          <ApplicationsDataTable applications={applications} />
        </>
      )}
    </div>
  );
}
