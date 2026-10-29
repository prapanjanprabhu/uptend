"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CONTROL_PLANE_URL } from "@/lib/config";
import styles from "@/components/site.module.css";

/** "Continue with Healer" card on the public website. It asks the Control Plane
 * from the browser (not the server) whether a session exists, and asks again
 * whenever the page is shown — so pressing Back from the dashboard, which can
 * restore a cached copy of this page, still shows it. */
export function ContinueCard() {
  const [username, setUsername] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const response = await fetch(`${CONTROL_PLANE_URL}/auth/me`, { credentials: "include" });
        const body = response.ok ? await response.json() : null;
        if (!cancelled) setUsername(body?.username ?? null);
      } catch {
        if (!cancelled) setUsername(null);
      }
    }
    check();
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  if (!username) return null;

  return (
    <section className={styles.continueSection} aria-label="Continue to your dashboard">
      <div className={styles.continueCard}>
        <h2>Continue with Healer</h2>
        <p>
          You&apos;re already signed in as <strong>{username}</strong>. Open your dashboard to
          manage servers, deploy applications and check health.
        </p>
        <div className={styles.continueBtns}>
          <Link href="/" className={`${styles.btn} ${styles.btnPrimary} ${styles.btnLg}`}>
            Open Dashboard
          </Link>
          <Link
            href="/deployments"
            className={`${styles.btn} ${styles.btnOutline} ${styles.btnLg}`}
          >
            View Deployments
          </Link>
        </div>
      </div>
    </section>
  );
}
