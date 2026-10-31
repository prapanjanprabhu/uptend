"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CONTROL_PLANE_URL } from "@/lib/config";
import { Logo } from "@/components/Logo";
import { isAcceptableCode, normalizeCode, safeNext, type LoginOut } from "@/lib/security";

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(`${CONTROL_PLANE_URL}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** The sign-in screen frame shared by both steps: a centred card on the same
 * page background as the public website (the site navbar is rendered by the
 * login page itself). */
function LoginShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="healer-login">
      <div className="healer-login-panel">
        {children}
        <p className="healer-login-legal">
          New here? <Link href="/signup">Request an account</Link>
        </p>
        <p className="healer-login-legal">
          Authorised use only. Sign-in attempts and administrative actions are recorded in the audit
          log.
        </p>
      </div>
    </main>
  );
}

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mfaToken) codeRef.current?.focus();
  }, [mfaToken]);

  function finish(result: LoginOut) {
    if (result.mfa_setup_required) {
      router.replace("/settings/security");
    } else {
      router.replace(safeNext(searchParams.get("next")));
    }
    router.refresh();
  }

  function backToPassword(message: string | null) {
    setMfaToken(null);
    setCode("");
    setPassword("");
    setError(message);
  }

  async function handlePassword(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    let response: Response;
    try {
      response = await post("/auth/login", { username, password });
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
    const result: LoginOut = await response.json();
    if (result.mfa_required && result.mfa_token) {
      setError(null);
      setMfaToken(result.mfa_token);
      return;
    }
    finish(result);
  }

  async function handleCode(event: FormEvent) {
    event.preventDefault();
    if (!mfaToken) return;
    setSubmitting(true);
    setError(null);

    let response: Response;
    try {
      response = await post("/auth/mfa/verify", {
        mfa_token: mfaToken,
        code: normalizeCode(code),
      });
    } catch {
      setSubmitting(false);
      setError("Could not reach the Control Plane.");
      return;
    }
    setSubmitting(false);

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const detail = typeof body?.detail === "string" ? body.detail : "";
      if (response.status === 429) {
        setError(detail || "Too many wrong codes — try again in a few minutes.");
      } else if (response.status === 401 && /expired/i.test(detail)) {
        backToPassword("Sign-in expired — enter your password again.");
      } else if (response.status === 401) {
        setError("That code is not valid. Check the code and try again.");
        codeRef.current?.focus();
      } else {
        setError(detail || "Could not verify the code.");
      }
      return;
    }
    finish(await response.json());
  }

  if (mfaToken) {
    return (
      <LoginShell>
        <form className="healer-login-card" onSubmit={handleCode}>
          <div className="healer-login-card-logo">
            <Logo iconSize={72} />
          </div>
          <h1 className="healer-login-title">Two-step verification</h1>
          <p className="healer-page-description">
            Two-step sign-in. Enter the 6-digit code from your authenticator app, or one of your
            recovery codes.
          </p>

          <label className="healer-field">
            Verification code
            <input
              ref={codeRef}
              type="text"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>

          <div className="healer-error" role="alert" hidden={!error}>
            {error}
          </div>

          <button type="submit" disabled={submitting || !isAcceptableCode(code)}>
            {submitting ? "Verifying…" : "Verify"}
          </button>
          <button
            type="button"
            className="healer-ghost-button"
            style={{ marginTop: 8 }}
            onClick={() => backToPassword(null)}
          >
            Back to password
          </button>
        </form>
      </LoginShell>
    );
  }

  return (
    <LoginShell>
      <form className="healer-login-card" onSubmit={handlePassword}>
        <div className="healer-login-card-logo">
          <Logo iconSize={72} />
        </div>
        <h1 className="healer-login-title">Sign in</h1>
        <p className="healer-page-description">Sign in to manage servers and deployments.</p>

        <label className="healer-field">
          Username or email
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

        <div className="healer-error" role="alert" hidden={!error}>
          {error}
        </div>

        <button type="submit" disabled={submitting} aria-busy={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </LoginShell>
  );
}
