"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import styles from "@/components/site.module.css";
import { CONTROL_PLANE_URL } from "@/lib/config";

/** Self-service sign-up: creates a new organisation with the signer as its
 * administrator, signs them in, and opens their dashboard. Next time they sign
 * in with this email (or username) and password. */
export function SignupForm() {
  const router = useRouter();
  const [form, setForm] = useState({ username: "", email: "", password: "", organisation: "" });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    let response: Response;
    try {
      response = await fetch(`${CONTROL_PLANE_URL}/auth/register`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: form.username.trim(),
          email: form.email.trim(),
          password: form.password,
          organisation_name: form.organisation.trim(),
        }),
      });
    } catch {
      setSubmitting(false);
      setError("Could not reach the server. Please try again.");
      return;
    }
    if (!response.ok) {
      setSubmitting(false);
      const body = await response.json().catch(() => ({}));
      if (response.status === 409 && typeof body.detail === "string") {
        setError(body.detail.charAt(0).toUpperCase() + body.detail.slice(1) + ".");
      } else {
        setError(
          "Please check your details: the username needs 3+ letters, numbers, dots or dashes, the email must be valid and the password needs 8+ characters.",
        );
      }
      return;
    }
    // replace, not push: Back from the dashboard should land on the website.
    router.replace("/");
    router.refresh();
  }

  return (
    <main className={styles.formShell}>
      <div className={styles.formCard}>
        <h1>Create your account</h1>
        <p>
          Set up your organisation, then add your servers and applications. You&apos;ll log in with
          your email and password next time.
        </p>
        <form onSubmit={handleSubmit}>
          <div className={styles.formRow}>
            <label className="uptend-field">
              Username
              <input
                required
                minLength={3}
                autoComplete="username"
                value={form.username}
                onChange={set("username")}
              />
            </label>
            <label className="uptend-field">
              Email
              <input
                required
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={set("email")}
              />
            </label>
          </div>
          <label className="uptend-field">
            Password
            <input
              required
              type="password"
              minLength={8}
              autoComplete="new-password"
              value={form.password}
              onChange={set("password")}
            />
          </label>
          <label className="uptend-field">
            Organisation name
            <input
              required
              minLength={2}
              autoComplete="organization"
              value={form.organisation}
              onChange={set("organisation")}
            />
          </label>
          <div className="uptend-error" role="alert" hidden={!error}>
            {error}
          </div>
          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting}
            className={`${styles.btn} ${styles.btnPrimary} ${styles.btnLg}`}
            style={{ width: "100%" }}
          >
            {submitting ? "Creating your account…" : "Sign up"}
          </button>
        </form>
        <p className={styles.formNote}>
          Already have an account? <Link href="/login">Log in</Link>
        </p>
      </div>
    </main>
  );
}
