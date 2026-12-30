import { DEPLOYMENT_STATUS } from "@/components/deploymentFormat";
import styles from "@/components/deployment.module.css";
import type { DeploymentDetail } from "@/lib/types";

/** A deployment's status as a coloured pill with an icon, so colour is never the only signal. */
export function DeploymentStatusPill({
  status,
  small = false,
}: {
  status: DeploymentDetail["status"];
  small?: boolean;
}) {
  const meta = DEPLOYMENT_STATUS[status] ?? {
    label: status,
    icon: "●",
    tone: "muted" as const,
  };
  return (
    <span
      className={`${styles.pill} ${small ? styles.pillSmall : ""} ${styles[`tone-${meta.tone}`]}`}
    >
      <span className={`${styles.pillIcon} ${meta.spins ? styles.spin : ""}`} aria-hidden="true">
        {meta.icon}
      </span>
      {meta.label}
    </span>
  );
}
