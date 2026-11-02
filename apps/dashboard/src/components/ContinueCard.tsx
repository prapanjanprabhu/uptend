"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { CONTROL_PLANE_URL } from "@/lib/config";
import s from "@/components/site.module.css";
import w from "@/components/welcome.module.css";

/** Hero actions on the public website. Signed out, it renders `children` (the
 * Get started / Log in buttons). Signed in, it swaps them for a "Continue with
 * Sentrix" panel in the same spot, so nothing is added above the page.
 *
 * `initialUsername` comes from the server so there is no flash. The browser
 * also re-checks the session whenever the page is shown, so pressing Back from
 * the dashboard (which can restore a cached copy) still shows the right state. */
export function ContinueCard({
  initialUsername,
  children,
}: {
  initialUsername: string | null;
  children: ReactNode;
}) {
  const [username, setUsername] = useState<string | null>(initialUsername);

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const response = await fetch(`${CONTROL_PLANE_URL}/auth/me`, { credentials: "include" });
        const body = response.ok ? await response.json() : null;
        if (!cancelled) setUsername(body?.username ?? null);
      } catch {
        // Control Plane unreachable: keep whatever the server rendered.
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

  if (!username) return <>{children}</>;

  return (
    <div className={w.continue}>
      <h2>Continue with Sentrix</h2>
      <p>
        You&apos;re signed in as <strong>{username}</strong>. Open your dashboard to manage servers,
        deploy applications and check health.
      </p>
      <div className={w.ctas}>
        <Link href="/" className={`${s.btn} ${s.btnPrimary} ${w.btnFull}`}>
          Open Dashboard
        </Link>
        <Link href="/deployments" className={`${s.btn} ${s.btnOutline} ${w.btnFull}`}>
          View Deployments
        </Link>
      </div>
    </div>
  );
}
