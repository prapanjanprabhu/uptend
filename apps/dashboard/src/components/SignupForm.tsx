"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { PersonIcon, BackpackIcon } from "@radix-ui/react-icons";
import styles from "@/components/site.module.css";
import { CONTROL_PLANE_URL } from "@/lib/config";

type AccountType = "solo" | "organisation";

const ACCOUNT_TYPES: { value: AccountType; title: string; hint: string; icon: JSX.Element }[] = [
  {
    value: "solo",
    title: "Just me",
    hint: "A solo developer with your own servers and apps.",
    icon: <PersonIcon width={18} height={18} />,
  },
  {
    value: "organisation",
    title: "A team or company",
    hint: "Name your organisation and invite colleagues later.",
    icon: <BackpackIcon width={18} height={18} />,
  },
];

/** Self-service sign-up, for a solo developer or for an organisation. A solo
 * developer gets a personal workspace named after them, so they never have to
 * make up an organisation name. Either way the signer becomes its
 * administrator, is signed in, and lands on their dashboard. Next time they sign
 * in with this email (or username) and password.
 *
 * The fields keep their own values and are read when the form is sent. On a
 * slow machine people start typing before the page's script has loaded, and
 * fields held in React state would be wiped when it took over. */
export function SignupForm() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [accountType, setAccountType] = useState<AccountType>("solo");
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Pick up anything typed or chosen before the script loaded.
  useEffect(() => {
    if (!formRef.current) return;
    const data = new FormData(formRef.current);
    const chosen = data.get("account_type");
    if (chosen === "solo" || chosen === "organisation") setAccountType(chosen);
    setUsername(String(data.get("username") ?? ""));
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "");
    setSubmitting(true);
    setError(null);
    let response: Response;
    try {
      response = await fetch(`${CONTROL_PLANE_URL}/auth/register`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: field("username").trim(),
          email: field("email").trim(),
          password: field("password"),
          account_type: accountType,
          ...(accountType === "organisation"
            ? { organisation_name: field("organisation_name").trim() }
            : {}),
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
          Then add your servers and applications. You&apos;ll log in with your email and password
          next time.
        </p>
        {/* method="post": sent before the script loads, the browser would
            otherwise put the password in the address bar. */}
        <form ref={formRef} method="post" onSubmit={handleSubmit}>
          <div className={styles.formRow}>
            <label className="uptend-field">
              Username
              <input
                required
                minLength={3}
                name="username"
                autoComplete="username"
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label className="uptend-field">
              Email
              <input required type="email" name="email" autoComplete="email" />
            </label>
          </div>
          <label className="uptend-field">
            Password
            <input
              required
              type="password"
              minLength={8}
              name="password"
              autoComplete="new-password"
            />
          </label>
          <fieldset className={styles.accountChoice}>
            <legend>Who is this account for?</legend>
            {ACCOUNT_TYPES.map((option) => (
              <label key={option.value} className={styles.accountOption}>
                <input
                  type="radio"
                  name="account_type"
                  value={option.value}
                  defaultChecked={option.value === "solo"}
                  onChange={() => setAccountType(option.value)}
                />
                <span className={styles.accountIcon} aria-hidden="true">
                  {option.icon}
                </span>
                <span className={styles.accountTitle}>{option.title}</span>
                <span className={styles.accountHint}>{option.hint}</span>
                <span className={styles.accountCheck} aria-hidden="true">
                  ✓
                </span>
              </label>
            ))}
          </fieldset>
          {accountType === "organisation" ? (
            <label className="uptend-field">
              Organisation name
              <input required minLength={2} name="organisation_name" autoComplete="organization" />
            </label>
          ) : (
            <p className={styles.workspaceNote}>
              You&apos;ll get a personal workspace
              {username.trim() ? (
                <>
                  , <strong>{username.trim().toLowerCase()}&apos;s workspace</strong>
                </>
              ) : null}
              . You can still invite people to it later.
            </p>
          )}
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
