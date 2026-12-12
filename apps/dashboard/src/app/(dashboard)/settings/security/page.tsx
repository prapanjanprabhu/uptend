import { SecuritySettings } from "@/components/SecuritySettings";

export default function SecurityPage() {
  return (
    <div>
      <h1 className="uptend-page-title">Security</h1>
      <p className="uptend-page-description">
        Two-step sign-in adds an authenticator-app code to your password.
      </p>
      <div style={{ marginTop: 20 }}>
        <SecuritySettings />
      </div>
    </div>
  );
}
