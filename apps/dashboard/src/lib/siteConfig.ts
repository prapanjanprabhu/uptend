// Public-website settings that belong to whoever runs this Sentrix instance, not to the
// code: a contact address and optional social profiles. They are read at request time from
// the server environment (the `.env` the compose stack already loads), so changing them needs
// a restart but no rebuild. Anything left empty is simply not shown; nothing is ever invented.

export type SocialKind = "github" | "linkedin" | "x";

export interface SocialLink {
  kind: SocialKind;
  label: string;
  href: string;
}

const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Only absolute https:// (or http:// for local use) URLs are accepted, so an odd value in the
 * environment can never become a `javascript:` link. */
function webUrl(value: string | undefined): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export interface SiteConfig {
  /** Where general enquiries go; undefined until the operator sets SITE_CONTACT_EMAIL. */
  contactEmail?: string;
  social: SocialLink[];
}

export function siteConfig(): SiteConfig {
  const email = text(process.env.SITE_CONTACT_EMAIL);
  const social: SocialLink[] = [];
  const github = webUrl(process.env.SITE_GITHUB_URL);
  const linkedin = webUrl(process.env.SITE_LINKEDIN_URL);
  const x = webUrl(process.env.SITE_X_URL);
  if (github) social.push({ kind: "github", label: "GitHub", href: github });
  if (linkedin) social.push({ kind: "linkedin", label: "LinkedIn", href: linkedin });
  if (x) social.push({ kind: "x", label: "X (Twitter)", href: x });
  return { contactEmail: email && EMAIL.test(email) ? email : undefined, social };
}
