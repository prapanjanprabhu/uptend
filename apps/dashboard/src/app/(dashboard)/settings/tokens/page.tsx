import { ApiTokensView } from "@/components/ApiTokensView";

export default function TokensPage() {
  return (
    <div>
      <h1 className="healer-page-title">API tokens</h1>
      <p className="healer-page-description">
        Long-lived credentials for scripts and CI. Each token carries only the permissions you
        choose.
      </p>
      <div style={{ marginTop: 20 }}>
        <ApiTokensView />
      </div>
    </div>
  );
}
