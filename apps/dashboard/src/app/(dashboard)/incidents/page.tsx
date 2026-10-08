import { IncidentsView } from "@/components/IncidentsView";

export default function IncidentsPage() {
  return (
    <div className="healer-wide-page">
      <h1 className="healer-page-title">Incidents</h1>
      <p className="healer-page-description">
        Problems Healer detected, what it did about them automatically, and what needs a human.
        Active incidents refresh every few seconds.
      </p>
      <IncidentsView />
    </div>
  );
}
