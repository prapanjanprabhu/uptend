import Link from "next/link";
import { currentUsername } from "@/lib/siteAuth";
import { Logo } from "@/components/Logo";
import { SocialIcon } from "@/components/SocialIcon";
import { siteConfig } from "@/lib/siteConfig";
import styles from "@/components/site.module.css";

/** Top navigation of the public website. One Log in entry serves everyone,
 * administrators included; Sign up requests an account. */
export async function SiteNav() {
  const username = await currentUsername();
  return (
    <header className={styles.nav}>
      <div className={`${styles.wrap} ${styles.navInner}`}>
        <Link href="/" aria-label="Uptend home" className={styles.navBrand}>
          <Logo iconSize={32} />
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
              <span className={styles.navUser} title={username}>
                {username}
              </span>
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
  const { social } = siteConfig();
  return (
    <footer id="site-footer" className={styles.footer}>
      <div className={styles.wrap}>
        <div className={styles.footerCols}>
          <div className={styles.footerCol}>
            <Logo iconSize={38} />
            <p className={styles.footerNote} style={{ margin: 0, maxWidth: "36ch" }}>
              Self-hosted deployment and application management for Windows and Linux servers.
            </p>
            {social.length > 0 && (
              <ul className={styles.footerSocial} aria-label="Uptend on social media">
                {social.map((link) => (
                  <li key={link.kind}>
                    <a href={link.href} target="_blank" rel="noopener noreferrer" aria-label={link.label}>
                      <SocialIcon kind={link.kind} size={20} />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <nav className={styles.footerCol} aria-label="Product">
            <h3>Product</h3>
            <a href="/welcome#features">Features</a>
            <a href="/welcome#how-it-works">How it works</a>
            <a href="/welcome#use-cases">Use cases</a>
            <a href="/welcome#security">Security</a>
            <a href="/welcome#faq">FAQ</a>
          </nav>
          <nav className={styles.footerCol} aria-label="Platform">
            <h3>Platform</h3>
            <a href="/welcome#features">Windows &amp; Linux agents</a>
            <a href="/welcome#features">Blue-green deployments</a>
            <a href="/welcome#features">Rollbacks</a>
            <a href="/welcome#security">Automatic recovery</a>
            <a href="/welcome#security">Audit trail</a>
          </nav>
          <nav className={styles.footerCol} aria-label="Resources">
            <h3>Resources</h3>
            <Link href="/docs">Documentation</Link>
            <a href="/welcome#faq">FAQ</a>
            <Link href="/contact">Contact</Link>
            <Link href="/login">Log in</Link>
            <Link href="/signup">Sign up</Link>
          </nav>
        </div>
        <div className={styles.footerBar}>
          <p>© {new Date().getFullYear()} Uptend. All rights reserved.</p>
          <nav className={styles.footerLegal} aria-label="Legal">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
          </nav>
          <p className={styles.footerBadge}>
            <i aria-hidden="true" /> Self-hosted · your data stays on your servers
          </p>
          <a href="#top" className={styles.footerTop}>
            Back to top ↑
          </a>
        </div>
      </div>
    </footer>
  );
}
