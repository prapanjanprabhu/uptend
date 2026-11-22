import type { ReactNode } from "react";
import { SiteFooter, SiteNav } from "@/components/SiteChrome";
import styles from "@/components/site.module.css";

export interface TocItem {
  id: string;
  label: string;
}

/** Shared page for the website's reading pages (documentation, privacy, terms, contact):
 * the usual navbar and footer around a narrow, comfortable column of text. */
export function SiteArticle({
  eyebrow,
  title,
  lead,
  updated,
  toc,
  children,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  /** Shown as "Last updated ..." under the lead, for legal pages. */
  updated?: string;
  /** Optional in-page contents list, rendered above the text. */
  toc?: TocItem[];
  children: ReactNode;
}) {
  return (
    <div className={styles.page}>
      <SiteNav />
      <main className={styles.article}>
        <header className={styles.articleHead}>
          <span className={styles.articleEyebrow}>{eyebrow}</span>
          <h1>{title}</h1>
          <p className={styles.articleLead}>{lead}</p>
          {updated && <p className={styles.articleMeta}>Last updated {updated}</p>}
        </header>
        {toc && toc.length > 0 && (
          <nav className={styles.toc} aria-label="On this page">
            <b>On this page</b>
            <ul>
              {toc.map((item) => (
                <li key={item.id}>
                  <a href={`#${item.id}`}>{item.label}</a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className={styles.prose}>{children}</div>
      </main>
      <SiteFooter />
    </div>
  );
}
