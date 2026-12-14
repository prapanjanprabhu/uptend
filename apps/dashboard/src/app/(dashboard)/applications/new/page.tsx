import { ApplicationForm } from "@/components/ApplicationForm";
import { Can } from "@/components/Can";
import { PageHeader } from "@/components/PageHeader";

const NO_ACCESS = (
  <div>
    <PageHeader title="Add Application" />
    <p className="uptend-card-description">
      Adding applications requires the Administrator or Member role.
    </p>
  </div>
);

export default function NewApplicationPage() {
  return (
    <Can permission="manage_applications" fallback={NO_ACCESS}>
      <ApplicationForm />
    </Can>
  );
}
