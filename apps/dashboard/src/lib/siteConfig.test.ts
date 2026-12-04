import { afterEach, describe, expect, it, vi } from "vitest";
import { siteConfig } from "./siteConfig";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("siteConfig", () => {
  it("shows nothing when nothing is configured", () => {
    vi.stubEnv("SITE_CONTACT_EMAIL", "");
    vi.stubEnv("SITE_GITHUB_URL", "");
    vi.stubEnv("SITE_LINKEDIN_URL", "");
    vi.stubEnv("SITE_X_URL", "");
    expect(siteConfig()).toEqual({ contactEmail: undefined, social: [] });
  });

  it("returns a valid contact email and trims it", () => {
    vi.stubEnv("SITE_CONTACT_EMAIL", "  hello@example.com ");
    expect(siteConfig().contactEmail).toBe("hello@example.com");
  });

  it("drops an email that is not an address", () => {
    vi.stubEnv("SITE_CONTACT_EMAIL", "not an email");
    expect(siteConfig().contactEmail).toBeUndefined();
  });

  it("keeps http(s) profile links in a stable order", () => {
    vi.stubEnv("SITE_X_URL", "https://x.com/example");
    vi.stubEnv("SITE_GITHUB_URL", "https://github.com/example");
    vi.stubEnv("SITE_LINKEDIN_URL", "https://www.linkedin.com/company/example");
    expect(siteConfig().social.map((s) => s.kind)).toEqual(["github", "linkedin", "x"]);
  });

  it("never turns a non-web value into a link", () => {
    vi.stubEnv("SITE_GITHUB_URL", "javascript:alert(1)");
    vi.stubEnv("SITE_LINKEDIN_URL", "example.com/no-scheme");
    expect(siteConfig().social).toEqual([]);
  });
});
