import Link from "next/link";
import { IncidentDetailView } from "@/components/IncidentDetailView";
import styles from "@/components/incidents.module.css";

export default function IncidentDetailPage({ params }: { params: { id: string } }) {
  return (
    <div className="healer-wide-page">
      <Link href="/incidents" className={styles.backLink}>
        ← All incidents
      </Link>
      <h1 className="healer-page-title">Incident</h1>
      <IncidentDetailView id={params.id} />
    </div>
  );
}
