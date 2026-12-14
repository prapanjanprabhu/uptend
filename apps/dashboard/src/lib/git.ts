// Git sources: the rules the Control Plane (app/schemas/uptend_yaml.py
// git_url_problem) and the Agent (git_source.go) apply, so the form can say
// what is wrong before saving.

export interface GitSourceFields {
  location: string;
  ref?: string | null;
  username?: string | null;
  subdirectory?: string | null;
}

/** Why an address cannot be a Git source, or null when it can. */
export function gitAddressProblem(address: string, hasToken = false): string | null {
  const text = address.trim();
  if (!text) return null;
  if (
    /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:/.test(text) ||
    /^(ssh|git\+ssh|ssh\+git):\/\//i.test(text)
  ) {
    return "SSH addresses are not supported: use the repository's https:// address.";
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "Enter the repository's https:// address, for example https://github.com/acme/shop.git.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "The address must start with https://.";
  }
  if (url.protocol === "http:" && hasToken) {
    return "An access token is only sent over https://: use the https:// address.";
  }
  if (url.username || url.password) {
    return "Do not put a username or token in the address: use the access token field.";
  }
  if (url.search || url.hash) return "The address must not contain ? or #.";
  return null;
}

/** scheme://host[:port], lower-cased: where an access token may be sent. */
export function gitOrigin(address: string): string {
  try {
    const url = new URL(address.trim());
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return "";
  }
}

/** "github.com/acme/shop.git @ main, folder web": a source in one line. */
export function describeGitSource(source: GitSourceFields): string {
  let address = source.location;
  try {
    const url = new URL(source.location);
    address = `${url.host}${url.pathname}`;
  } catch {
    // shown as saved
  }
  const parts = [`${address} @ ${source.ref || "default branch"}`];
  if (source.subdirectory) parts.push(`folder ${source.subdirectory}`);
  return parts.join(", ");
}

export function shortCommit(commit: string | null | undefined): string {
  return commit ? commit.slice(0, 12) : "";
}
