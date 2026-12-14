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

/** Website footer: the brand with what Uptend is, four link columns (the
 * landing page, the platform guides in /docs, resources, and the visitor's
 * account), then copyright and legal links. */
export async function SiteFooter() {
  const { social, contactEmail } = siteConfig();
  const username = await currentUsername();
  return (
    <footer id="site-footer" className={styles.footer}>
      <div className={styles.wrap}>
        <div className={styles.footerCols}>
          <div className={`${styles.footerCol} ${styles.footerBrand}`}>
            <Logo iconSize={38} />
            <p className={styles.footerTagline}>
              Self-hosted deployment and application management for Windows and Linux servers.
              Deploy, scale, roll back and recover from one place.
            </p>
            <p className={styles.footerBadge}>
              <i aria-hidden="true" /> Self-hosted · your data stays on your servers
            </p>
            {contactEmail && (
              <a className={styles.footerMail} href={`mailto:${contactEmail}`}>
                {contactEmail}
              </a>
            )}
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
            <Link href="/docs#servers">Connect a server</Link>
            <Link href="/docs#deploy">Deploy an application</Link>
            <Link href="/docs#scale-heal">Scaling and self-healing</Link>
            <Link href="/docs#rollback">Roll back a release</Link>
            <Link href="/docs#access">Roles and access</Link>
          </nav>
          <nav className={styles.footerCol} aria-label="Resources">
            <h3>Resources</h3>
            <Link href="/docs">Documentation</Link>
            <Link href="/docs#install">Install guide</Link>
            <Link href="/docs#network">Network and firewall</Link>
            <Link href="/docs#operate">Backups and operations</Link>
            <Link href="/contact">Contact</Link>
          </nav>
          <nav className={styles.footerCol} aria-label="Account">
            <h3>Account</h3>
            {username ? (
              <>
                <Link href="/">Open dashboard</Link>
                <Link href="/deployments">Deployments</Link>
                <Link href="/settings">Account settings</Link>
              </>
            ) : (
              <>
                <Link href="/login">Log in</Link>
                <Link href="/signup">Sign up</Link>
              </>
            )}
          </nav>
        </div>
        <div className={styles.footerBar}>
          <div className={styles.footerBarStart}>
            <p>© {new Date().getFullYear()} Uptend. All rights reserved.</p>
            <nav className={styles.footerLegal} aria-label="Legal">
              <Link href="/privacy">Privacy</Link>
              <Link href="/terms">Terms</Link>
            </nav>
          </div>
          <a href="#top" className={styles.footerTop}>
            Back to top ↑
          </a>
        </div>
      </div>
    </footer>
  );
}
