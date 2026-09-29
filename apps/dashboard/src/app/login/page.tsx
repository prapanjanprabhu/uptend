"use client";

import { type FormEvent, Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CONTROL_PLANE_URL } from "@/lib/config";
import { Logo } from "@/components/Logo";

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    let response: Response;
    try {
      response = await fetch(`${CONTROL_PLANE_URL}/auth/login`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
    } catch {
      setSubmitting(false);
      setError("Could not reach the Control Plane.");
      return;
    }

    setSubmitting(false);

    if (!response.ok) {
      setError("Invalid username or password.");
      return;
    }

    // Only ever redirect same-origin: `next` comes from a query param an
    // attacker could craft into a shared link (middleware.ts always sets a
    // safe one itself, but nothing stops a hand-crafted
    // `/login?next=https://evil.example` from being shared).
    const rawNext = searchParams.get("next");
    const next = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";
    router.push(next);
    router.refresh();
  }

  return (
    <div className="healer-login">
      <form className="healer-login-card" onSubmit={handleSubmit}>
        <div style={{ marginBottom: 12 }}>
          <Logo iconSize={34} textClassName="healer-login-brand-text" />
        </div>
        <p className="healer-page-description">Sign in to manage servers and deployments.</p>

        <label className="healer-field">
          Username
          <input
            type="text"
            required
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>

        <label className="healer-field">
          Password
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>

        {error && <div className="healer-error">{error}</div>}

        <button type="submit" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
