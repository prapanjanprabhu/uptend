import Link from "next/link";
import { currentUsername } from "@/lib/siteAuth";
import { Logo } from "@/components/Logo";
import styles from "@/components/site.module.css";

/** Top navigation of the public website. One Log in entry serves everyone,
 * administrators included; Sign up requests an account. */
export async function SiteNav() {
  const username = await currentUsername();
  return (
    <header className={styles.nav}>
      <div className={`${styles.wrap} ${styles.navInner}`}>
        <Link href="/" aria-label="Gwings home" className={styles.navBrand}>
          <Logo iconOnly iconSize={36} />
        </Link>
        <nav className={styles.navLinks} aria-label="Website">
          <a href="/welcome#features">Features</a>
          <a href="/welcome#how-it-works">How it works</a>
          <a href="/welcome#security">Security</a>
        </nav>
        <details className={styles.mobileMenu}>
          <summary aria-label="Menu">
            <span />
            <span />
            <span />
          </summary>
          <nav className={styles.mobileMenuPanel} aria-label="Website (mobile)">
            <a href="/welcome#features">Features</a>
            <a href="/welcome#how-it-works">How it works</a>
            <a href="/welcome#security">Security</a>
          </nav>
        </details>
        <div className={styles.navActions}>
          {username ? (
            <>
              <span className={styles.navUser}>{username}</span>
              <Link href="/" className={`${styles.btn} ${styles.btnPrimary}`}>
                Open dashboard
              </Link>
            </>
          ) : (
            <>
              <Link href="/login" className={`${styles.btn} ${styles.btnGhost}`}>
                Log in
              </Link>
              <Link href="/signup" className={`${styles.btn} ${styles.btnPrimary}`}>
                Sign up
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.wrap}>
        <div className={styles.footerCols}>
          <div className={styles.footerCol}>
            <Logo iconSize={38} />
            <p className={styles.footerNote} style={{ margin: 0, maxWidth: "36ch" }}>
              Self-hosted deployment and application management for Windows and Linux servers.
            </p>
          </div>
          <nav className={styles.footerCol} aria-label="Product">
            <h3>Product</h3>
            <a href="/welcome#features">Features</a>
            <a href="/welcome#how-it-works">How it works</a>
            <a href="/welcome#security">Security</a>
          </nav>
          <nav className={styles.footerCol} aria-label="Account">
            <h3>Account</h3>
            <Link href="/login">Log in</Link>
            <Link href="/signup">Sign up</Link>
          </nav>
        </div>
        <p className={styles.footerNote}>
          © {new Date().getFullYear()} Gwings. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
