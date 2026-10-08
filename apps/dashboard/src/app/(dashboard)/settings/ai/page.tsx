import { AiSettingsView } from "@/components/AiSettingsView";

export default function AiSettingsPage() {
  return (
    <div>
      <h1 className="healer-page-title">AI assistant</h1>
      <p className="healer-page-description">
        Optional help analysing incidents. It suggests; people approve.
      </p>
      <div style={{ marginTop: 20 }}>
        <AiSettingsView />
      </div>
    </div>
  );
}
