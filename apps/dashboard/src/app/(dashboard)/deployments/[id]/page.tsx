import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "@radix-ui/react-icons";
import { PageHeader } from "@/components/PageHeader";
import { cookies } from "next/headers";
import { DeploymentDetailView } from "@/components/DeploymentDetailView";
import { kindLabel } from "@/components/deploymentFormat";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import type { Application, DeploymentDetail } from "@/lib/types";

function authHeaders(): HeadersInit {
  const cookieHeader = cookies().toString();
  return cookieHeader ? { cookie: cookieHeader } : {};
}

async function getDeployment(id: string): Promise<DeploymentDetail | null> {
  const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/deployments/${id}`, {
    headers: authHeaders(),
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`failed to load deployment: HTTP ${response.status}`);
  return response.json();
}

/** The application's name, for the header; the page still works without it. */
async function getApplicationName(id: string): Promise<string | null> {
  try {
    const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/applications/${id}`, {
      headers: authHeaders(),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const application: Application = await response.json();
    return application.name;
  } catch {
    return null;
  }
}

export default async function DeploymentDetailPage({ params }: { params: { id: string } }) {
  const detail = await getDeployment(params.id);
  if (!detail) notFound();
  const applicationName = await getApplicationName(detail.application_id);

  return (
    <div>
      <PageHeader
        title={applicationName ? `${kindLabel(detail.kind)} of ${applicationName}` : "Deployment"}
        description={
          <>
            Release {detail.release_version} of{" "}
            <Link href={`/applications/${detail.application_id}`}>
              {applicationName ?? "this application"}
            </Link>
            : every step the Agent ran, the instances it touched, and its full log.
          </>
        }
        actions={
          <>
            <Link href={`/applications/${detail.application_id}`} className="uptend-btn-secondary">
              Open application
            </Link>
            <Link href="/deployments" className="uptend-btn-secondary">
              <ArrowLeftIcon width={14} height={14} /> All deployments
            </Link>
          </>
        }
      />
      <DeploymentDetailView initialDetail={detail} applicationName={applicationName} />
    </div>
  );
}
