"use client";

import styles from "./security.module.css";

/** Shown on /settings/security while the signed-in role must have a second
 * factor but has not enrolled one yet. */
export function MfaPolicyBanner({ setupRequired }: { setupRequired: boolean }) {
  if (!setupRequired) return null;
  return (
    <div className={styles.banner} role="alert">
      <div className={styles.bannerTitle}>Your role requires a second factor</div>
      Your role requires a second factor before you can use Sentrix. Set up an authenticator app
      below to continue.
    </div>
  );
}
