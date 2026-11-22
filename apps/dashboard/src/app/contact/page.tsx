import type { Metadata } from "next";
import Link from "next/link";
import { SiteArticle } from "@/components/SiteArticle";
import { SocialIcon } from "@/components/SocialIcon";
import { siteConfig } from "@/lib/siteConfig";
import styles from "@/components/site.module.css";

export const metadata: Metadata = {
  title: { absolute: "Contact · Sentrix" },
  description: "Who to talk to about an account, a sign-in problem or Sentrix itself.",
};

export default function ContactPage() {
  const { contactEmail, social } = siteConfig();
  return (
    <SiteArticle
      eyebrow="Contact"
      title="Get in touch"
      lead="Pick the option that fits. For anything about your own account or servers, your organisation's administrator is the fastest route."
    >
      <div className={styles.contactGrid}>
        <article className={styles.contactCard}>
          <h2>Need an account?</h2>
          <p>Create an account to set up your organisation and start adding servers.</p>
          <Link href="/signup" className={`${styles.btn} ${styles.btnPrimary}`}>
            Sign up
          </Link>
        </article>

        <article className={styles.contactCard}>
          <h2>Can&apos;t sign in?</h2>
          <p>
            Locked out or lost your two-step device? Ask your administrator for help. They can clear a
            lost second factor for you.
          </p>
          <Link href="/login" className={`${styles.btn} ${styles.btnGhost}`}>
            Go to sign in
          </Link>
        </article>

        <article className={styles.contactCard}>
          <h2>Questions about Sentrix</h2>
          {contactEmail ? (
            <>
              <p>Write to us and we will get back to you.</p>
              <a href={`mailto:${contactEmail}`} className={`${styles.btn} ${styles.btnGhost}`}>
                {contactEmail}
              </a>
            </>
          ) : (
            <>
              <p>
                Start with the <Link href="/docs">documentation</Link> and the{" "}
                <Link href="/welcome#faq">FAQ</Link>. For anything else, contact the administrator of
                your Sentrix installation.
              </p>
            </>
          )}
        </article>
      </div>

      {social.length > 0 && (
        <section>
          <h2>Elsewhere</h2>
          <ul className={styles.socialList}>
            {social.map((link) => (
              <li key={link.kind}>
                <a href={link.href} target="_blank" rel="noopener noreferrer">
                  <SocialIcon kind={link.kind} /> {link.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </SiteArticle>
  );
}
