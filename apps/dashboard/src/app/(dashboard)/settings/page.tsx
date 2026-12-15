"use client";

import { type FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import styles from "@/components/security.module.css";
import { apiFetch } from "@/lib/api";
import { useCurrentUser, useHasPermission } from "@/components/CurrentUserProvider";

export default function SettingsPage() {
  const user = useCurrentUser();
  const canManageLicense = useHasPermission("manage_license");
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    const response = await apiFetch("/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    });
    setSubmitting(false);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(typeof body.detail === "string" ? body.detail : "Could not change your password.");
      return;
    }
    router.push("/login?next=%2Fsettings");
    router.refresh();
  }

  return (
    <div>
      <h1 className="uptend-page-title">Settings</h1>
      <p className="uptend-page-description">
        Your account and this deployment&apos;s operational defaults.
      </p>

      <div className="uptend-settings-grid">
        <div className="uptend-card">
          <div className="uptend-card-title">Account</div>
          <dl className="uptend-definition-list">
            <dt>Username</dt>
            <dd>{user.username}</dd>
            <dt>Roles</dt>
            <dd>{user.roles.join(", ")}</dd>
          </dl>
        </div>

        <Link href="/settings/security" className={`uptend-card ${styles.linkCard}`}>
          <div className="uptend-card-title">Security (two-step sign-in)</div>
          <p className="uptend-card-description">
            Add an authenticator-app code to your password and manage recovery codes.
          </p>
        </Link>

        {canManageLicense && (
          <Link href="/settings/license" className={`uptend-card ${styles.linkCard}`}>
            <div className="uptend-card-title">Licence</div>
            <p className="uptend-card-description">
              See how many servers this installation may manage, and add or replace the licence key.
            </p>
          </Link>
        )}

        <div className="uptend-card">
          <div className="uptend-card-title">Change password</div>
          <form onSubmit={handleSubmit}>
            <label className="uptend-field">
              Current password
              <input
                required
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </label>
            <label className="uptend-field">
              New password
              <input
                required
                type="password"
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </label>
            {error && <div className="uptend-error">{error}</div>}
            <button type="submit" disabled={submitting}>
              {submitting ? "Changing…" : "Change password"}
            </button>
          </form>
          <p className="uptend-card-description" style={{ marginTop: 8 }}>
            Changing your password signs you out everywhere else and requires logging in again here.
          </p>
        </div>

        <div className="uptend-card">
          <div className="uptend-card-title">Operational defaults</div>
          <p className="uptend-card-description">
            These are set for the whole deployment via environment configuration, not per-user — see
            docs/metrics-and-logs.md and docs/self-healing.md.
          </p>
          <dl className="uptend-definition-list">
            <dt>Metrics retention</dt>
            <dd>7 days (default)</dd>
            <dt>Health check loop</dt>
            <dd>Continuous, every 5 seconds per due instance</dd>
          </dl>
        </div>
      </div>
    </div>
  );
}
