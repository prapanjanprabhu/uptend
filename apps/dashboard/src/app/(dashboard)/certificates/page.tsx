import { cookies } from "next/headers";
import { CertificatesDataTable } from "@/components/CertificatesDataTable";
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

export default async function CertificatesPage() {
  const applications = await getApplications();
  const withDomains = applications?.filter((a) => a.config.domain?.hostname) ?? [];
  const withTls = withDomains.filter((a) => a.config.domain?.cert_path && a.config.domain?.key_path);
  const missing = withDomains.length - withTls.length;

  return (
    <div>
      <PageHeader
        title="Certificates"
        description="Existing CRT/KEY filesystem paths referenced by each application's domain — Sentrix never generates or uploads certificate material (no ACME). See docs/security-boundaries.md."
      />

      {applications === null ? (
        <div className="healer-error">
          Could not reach the Control Plane — certificate references are unavailable right now.
        </div>
      ) : withDomains.length === 0 ? (
        <EmptyState
          title="No application has a domain configured yet."
          text="Add a domain with certificate and key paths on an application's edit page."
        />
      ) : (
        <>
          <StatStrip
            stats={[
              { label: "Domains", value: withDomains.length },
              { label: "HTTPS configured", value: withTls.length, tone: "success" },
              { label: "Missing cert or key", value: missing, tone: missing > 0 ? "warning" : undefined },
            ]}
          />
          <CertificatesDataTable applications={withDomains} />
        </>
      )}
    </div>
  );
}
