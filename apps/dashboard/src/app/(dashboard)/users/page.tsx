"use client";

import { useEffect, useState } from "react";
import { PlusIcon } from "@radix-ui/react-icons";
import { apiFetch } from "@/lib/api";
import { useCurrentUser } from "@/components/CurrentUserProvider";
import { PageHeader } from "@/components/PageHeader";
import type { UserSummary } from "@/lib/types";
import { SkeletonLines } from "@/components/Skeleton";
import { LoadError } from "@/components/LoadError";

const ROLE_HELP: Record<string, string> = {
  Administrator: "Administrator: manages servers, applications and users",
  Member: "Member: manages servers and applications (no users or audit log)",
  Operator: "Operator: deploy, scale, restart and roll back",
  Viewer: "Viewer: read-only",
};

export default function UsersPage() {
  const currentUser = useCurrentUser();
  const isPlatform = currentUser.is_platform ?? true;
  const [users, setUsers] = useState<(UserSummary & { mfa_enabled?: boolean })[] | null>(null);
  const [roleOptions, setRoleOptions] = useState<string[]>(["Administrator", "Member", "Viewer"]);
  const [forbidden, setForbidden] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [adding, setAdding] = useState(false);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("Member");
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    try {
      const response = await apiFetch("/users");
      if (response.status === 403) {
        setForbidden(true);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setUsers(await response.json());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
      return;
    }
    const rolesResponse = await apiFetch("/users/roles").catch(() => null);
    if (rolesResponse?.ok) setRoleOptions(await rolesResponse.json());
  }

  useEffect(() => {
    load();
  }, []);

  async function createUser(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    const response = await apiFetch("/users", {
      method: "POST",
      body: JSON.stringify({
        username,
        email: email.trim() || null,
        password,
        roles: [role],
      }),
    });
    setSubmitting(false);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(
        typeof body.detail === "string"
          ? body.detail
          : "Could not create the user. Check the email address and use a password of 8+ characters.",
      );
      return;
    }
    setNotice(
      `Created ${username}. Share their ${email.trim() ? "email or username" : "username"} and the password you set so they can log in.`,
    );
    setUsername("");
    setEmail("");
    setPassword("");
    setRole("Member");
    setAdding(false);
    load();
  }

  async function setUserRole(userId: string, newRole: string) {
    const response = await apiFetch(`/users/${userId}/roles`, {
      method: "PATCH",
      body: JSON.stringify({ roles: [newRole] }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(typeof body.detail === "string" ? body.detail : "Could not change the role.");
      return;
    }
    setError(null);
    load();
  }

  async function toggleActive(user: UserSummary) {
    const action = user.is_active ? "deactivate" : "activate";
    if (
      user.is_active &&
      !confirm(`Deactivate ${user.username}? They will no longer be able to log in.`)
    ) {
      return;
    }
    await apiFetch(`/users/${user.id}/${action}`, { method: "POST" });
    load();
  }

  async function resetMfa(user: UserSummary) {
    if (
      !confirm(
        `Reset two-step sign-in for ${user.username}? They will sign in with a password only until they set it up again.`,
      )
    ) {
      return;
    }
    const response = await apiFetch(`/users/${user.id}/mfa/reset`, { method: "POST" });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(typeof body.detail === "string" ? body.detail : "Could not reset two-step sign-in.");
      return;
    }
    setError(null);
    load();
  }

  if (forbidden) {
    return (
      <div>
        <PageHeader title="Users" />
        <p className="uptend-card-description">Managing users requires the Administrator role.</p>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Users"
        description={
          isPlatform
            ? "Every account on the platform, with its organisation and role."
            : `People in ${currentUser.organisation_name ?? "your organisation"}. Add a user, choose their role, and share their login with them.`
        }
        actions={
          <button
            type="button"
            className="uptend-primary-button"
            onClick={() => setAdding((v) => !v)}
          >
            <PlusIcon width={14} height={14} aria-hidden="true" /> {adding ? "Cancel" : "Add user"}
          </button>
        }
      />

      {notice && (
        <div
          className="uptend-issue uptend-issue-success"
          role="status"
          style={{ marginBottom: 16 }}
        >
          {notice}
        </div>
      )}

      {adding && (
        <div className="uptend-card" style={{ maxWidth: 520, marginBottom: 20 }}>
          <div className="uptend-card-title">Add user</div>
          <form onSubmit={createUser}>
            <label className="uptend-field">
              Username
              <input
                required
                type="text"
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label className="uptend-field">
              Email
              <input
                type="email"
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="uptend-field">
              Password
              <input
                required
                type="password"
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label className="uptend-field">
              Role
              <select value={role} onChange={(e) => setRole(e.target.value)}>
                {roleOptions.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_HELP[r] ?? r}
                  </option>
                ))}
              </select>
            </label>
            {error && <div className="uptend-error">{error}</div>}
            <button type="submit" disabled={submitting} aria-busy={submitting}>
              {submitting ? "Creating…" : "Create user"}
            </button>
          </form>
        </div>
      )}

      {!adding && error && <div className="uptend-error">{error}</div>}

      {users === null ? (
        loadFailed ? (
          <LoadError what="users" onRetry={load} />
        ) : (
          <SkeletonLines />
        )
      ) : (
        <div className="uptend-table-scroll">
          <table className="uptend-table">
            <thead>
              <tr>
                <th>Username</th>
                <th>Email</th>
                {isPlatform && <th>Organisation</th>}
                <th>Role</th>
                <th>Status</th>
                <th>2-step</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const own = u.id === currentUser.id;
                const options = Array.from(new Set([...roleOptions, ...u.roles]));
                return (
                  <tr key={u.id}>
                    <td>
                      {u.username}
                      {own ? " (you)" : ""}
                    </td>
                    <td>{u.email ?? "—"}</td>
                    {isPlatform && <td>{u.organisation_name ?? "Platform"}</td>}
                    <td>
                      <select
                        aria-label={`Role for ${u.username}`}
                        value={u.roles[0] ?? ""}
                        disabled={own}
                        onChange={(e) => setUserRole(u.id, e.target.value)}
                      >
                        {options.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>{u.is_active ? "active" : "deactivated"}</td>
                    <td>{u.mfa_enabled ? "On" : "Off"}</td>
                    <td>
                      <button
                        className={u.is_active ? "uptend-btn-danger" : undefined}
                        onClick={() => toggleActive(u)}
                        disabled={own}
                      >
                        {u.is_active ? "Deactivate" : "Activate"}
                      </button>
                      {u.mfa_enabled && (
                        <button
                          className="uptend-btn-danger"
                          style={{ marginLeft: 8 }}
                          onClick={() => resetMfa(u)}
                          aria-label={`Reset 2-step for ${u.username}`}
                        >
                          Reset 2-step
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
