import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "./nav";

describe("NAV_ITEMS", () => {
  it("lists Reports for every user", () => {
    const byHref = Object.fromEntries(NAV_ITEMS.map((i) => [i.href, i]));
    expect(byHref["/reports"]).toMatchObject({ label: "Reports" });
    expect(byHref["/reports"]?.permission).toBeUndefined();
  });

  it("does not list the removed Incidents, Approvals and Automation pages", () => {
    const hrefs = NAV_ITEMS.map((i) => i.href);
    expect(hrefs).not.toContain("/incidents");
    expect(hrefs).not.toContain("/approvals");
    expect(hrefs).not.toContain("/automation");
  });

  it("does not list settings sub-pages", () => {
    expect(NAV_ITEMS.some((i) => i.href.startsWith("/settings/"))).toBe(false);
  });
});
