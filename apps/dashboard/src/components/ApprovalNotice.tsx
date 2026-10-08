import Link from "next/link";
import { approvalNotice, type ApprovalRequiredBody } from "@/lib/approvals";
import styles from "./approvals.module.css";

/** Shown by the action panels when an action endpoint answered with an
 * approval-required 202: nothing has run yet. */
export function ApprovalNotice({ body }: { body: ApprovalRequiredBody }) {
  return (
    <div className={styles.notice} role="status" aria-live="polite">
      <span>{approvalNotice(body)}</span>{" "}
      <Link href={`/approvals?id=${encodeURIComponent(body.approval_id)}`}>View request</Link>
    </div>
  );
}
