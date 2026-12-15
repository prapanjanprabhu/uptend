"use client";

import { type FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { useHasPermission } from "@/components/CurrentUserProvider";

export default function NewServerPage() {
  const router = useRouter();
  const canManageLicense = useHasPermission("manage_license");
  const [name, setName] = useState("");
  const [hostname, setHostname] = useState("");
  const [os, setOs] = useState<"linux" | "windows">("linux");
  const [error, setError] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setLimitReached(false);

    const response = await apiFetch("/servers", {
      method: "POST",
      body: JSON.stringify({ name, hostname, os }),
    });

    setSubmitting(false);

    if (!response.ok) {
      if (response.status === 402) {
        // The licence's server limit: the API explains how many are allowed.
        const body = await response.json().catch(() => ({}));
        setLimitReached(true);
        setError(
          typeof body.detail === "string"
            ? body.detail
            : "This installation's licence allows no more servers.",
        );
        return;
      }
      setError(
        response.status === 409
          ? "That hostname is already registered."
          : "Could not register the server.",
      );
      return;
    }

    const server = await response.json();
    router.push(`/servers/${server.id}`);
    router.refresh();
  }

  return (
    <div>
      <h1 className="uptend-page-title">Add Server</h1>
      <p className="uptend-page-description">
        Register a Windows or Linux server, then issue an enrollment token to install the Agent on
        it.
      </p>

      <form className="uptend-card" style={{ maxWidth: 420 }} onSubmit={handleSubmit}>
        <label className="uptend-field">
          Name
          <input required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="uptend-field">
          Hostname
          <input
            required
            placeholder="erp-01.internal"
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
          />
        </label>
        <label className="uptend-field">
          Operating system
          <select value={os} onChange={(e) => setOs(e.target.value as "linux" | "windows")}>
            <option value="linux">Linux</option>
            <option value="windows">Windows</option>
          </select>
        </label>

        {error && (
          <div className="uptend-error">
            {error}
            {limitReached && canManageLicense && (
              <>
                {" "}
                <Link href="/settings/license">Open licence settings</Link>
              </>
            )}
          </div>
        )}

        <button type="submit" disabled={submitting}>
          {submitting ? "Registering…" : "Register server"}
        </button>
      </form>
    </div>
  );
}
