"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import styles from "@/components/site.module.css";

// Healer accounts are created by an Administrator (Users page), so "Sign up"
// is an access request: it prepares the details for an administrator. Set
// NEXT_PUBLIC_ACCESS_REQUEST_EMAIL to have the request open as an email.
const REQUEST_EMAIL = process.env.NEXT_PUBLIC_ACCESS_REQUEST_EMAIL ?? "";

export function SignupForm() {
  const [form, setForm] = useState({ name: "", email: "", org: "", role: "Viewer", note: "" });
  const [submitted, setSubmitted] = useState(false);
  const [copied, setCopied] = useState(false);

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const summary = [
    "Healer access request",
    `Name: ${form.name}`,
    `Email: ${form.email}`,
    form.org && `Organisation: ${form.org}`,
    `Requested role: ${form.role}`,
    form.note && `Note: ${form.note}`,
  ]
    .filter(Boolean)
    .join("\n");

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
    } catch {
      // Clipboard blocked — the text is still on screen to copy by hand.
    }
  }

  return (
    <main className={styles.formShell}>
      <div className={styles.formCard}>
        {submitted ? (
          <>
            <h1>Request ready</h1>
            <div className={styles.success}>
              Accounts are created by a Healer administrator. Send the details below to yours and
              you&apos;ll be able to log in as soon as your account exists.
            </div>
            <pre className={styles.summary}>{summary}</pre>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {REQUEST_EMAIL && (
                <a
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  href={`mailto:${REQUEST_EMAIL}?subject=${encodeURIComponent(
                    "Healer access request",
                  )}&body=${encodeURIComponent(summary)}`}
                >
                  Email the administrator
                </a>
              )}
              <button type="button" className={styles.btn} onClick={copy}>
                {copied ? "Copied" : "Copy details"}
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnGhost}`}
                onClick={() => setSubmitted(false)}
              >
                Edit
              </button>
            </div>
          </>
        ) : (
          <>
            <h1>Create your account</h1>
            <p>
              Tell us who you are and the access you need. An administrator will set up your
              account.
            </p>
            <form onSubmit={handleSubmit}>
              <div className={styles.formRow}>
                <label className="healer-field">
                  Full name
                  <input required autoComplete="name" value={form.name} onChange={set("name")} />
                </label>
                <label className="healer-field">
                  Work email
                  <input
                    required
                    type="email"
                    autoComplete="email"
                    value={form.email}
                    onChange={set("email")}
                  />
                </label>
              </div>
              <div className={styles.formRow}>
                <label className="healer-field">
                  Organisation
                  <input autoComplete="organization" value={form.org} onChange={set("org")} />
                </label>
                <label className="healer-field">
                  Access needed
                  <select value={form.role} onChange={set("role")}>
                    <option value="Viewer">Viewer — read-only</option>
                    <option value="Operator">Operator — deploy &amp; scale</option>
                    <option value="Administrator">Administrator — full access</option>
                  </select>
                </label>
              </div>
              <label className="healer-field">
                Anything we should know? (optional)
                <textarea rows={3} value={form.note} onChange={set("note")} />
              </label>
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnPrimary} ${styles.btnLg}`}
                style={{ width: "100%" }}
              >
                Request access
              </button>
            </form>
            <p className={styles.formNote}>
              Already have an account? <Link href="/login">Log in</Link>
            </p>
          </>
        )}
      </div>
    </main>
  );
}
