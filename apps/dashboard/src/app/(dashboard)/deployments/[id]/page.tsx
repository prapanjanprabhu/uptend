import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "@radix-ui/react-icons";
import { PageHeader } from "@/components/PageHeader";
import { cookies } from "next/headers";
import { DeploymentDetailView } from "@/components/DeploymentDetailView";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import type { DeploymentDetail } from "@/lib/types";

async function getDeployment(id: string): Promise<DeploymentDetail | null> {
  const cookieHeader = cookies().toString();
  const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/deployments/${id}`, {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`failed to load deployment: HTTP ${response.status}`);
  return response.json();
}

export default async function DeploymentDetailPage({ params }: { params: { id: string } }) {
  const detail = await getDeployment(params.id);
  if (!detail) notFound();

  return (
    <div>
      <PageHeader
        title="Deployment"
        description={
          <>
            {detail.kind} for application <code>{detail.application_id}</code>, release{" "}
            {detail.release_version}.
          </>
        }
        actions={
          <Link href="/deployments" className="healer-btn-secondary">
            <ArrowLeftIcon width={14} height={14} /> All deployments
          </Link>
        }
      />
      <div className="healer-card" style={{ maxWidth: 720, marginTop: 20 }}>
        <DeploymentDetailView initialDetail={detail} />
      </div>
    </div>
  );
}
