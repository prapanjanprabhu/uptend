import { AutomationView } from "@/components/AutomationView";

export default function AutomationPage() {
  return (
    <div className="healer-wide-page">
      <h1 className="healer-page-title">Automation</h1>
      <p className="healer-page-description">
        Run backup checks, digests, deploys, releases, scaling and rolling restarts on a schedule,
        and choose which events are sent to email, Slack, Teams or a webhook.
      </p>
      <AutomationView />
    </div>
  );
}
