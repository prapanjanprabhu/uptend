import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { ApplicationForm } from "@/components/ApplicationForm";
import { Can } from "@/components/Can";
import { PageHeader } from "@/components/PageHeader";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import type { Application } from "@/lib/types";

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

const NO_ACCESS = (
  <div>
    <PageHeader title="Edit Application" />
    <p className="uptend-card-description">
      Editing applications requires the Administrator or Member role.
    </p>
  </div>
);

export default async function EditApplicationPage({ params }: { params: { id: string } }) {
  const application = await getApplication(params.id);
  if (!application) notFound();

  return (
    <Can permission="manage_applications" fallback={NO_ACCESS}>
      <ApplicationForm
        applicationId={application.id}
        initialConfig={application.config}
        sourceTokenSet={application.source_token_set ?? false}
      />
    </Can>
  );
}
