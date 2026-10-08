import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "./nav";

describe("NAV_ITEMS", () => {
  it("lists Automation and Reports for every user, alongside Incidents and Approvals", () => {
    const byHref = Object.fromEntries(NAV_ITEMS.map((i) => [i.href, i]));
    expect(byHref["/automation"]).toMatchObject({ label: "Automation" });
    expect(byHref["/automation"]?.permission).toBeUndefined();
    expect(byHref["/reports"]).toMatchObject({ label: "Reports" });
    expect(byHref["/reports"]?.permission).toBeUndefined();
    expect(byHref["/incidents"]).toBeDefined();
    expect(byHref["/approvals"]).toBeDefined();
  });

  it("does not list settings sub-pages", () => {
    expect(NAV_ITEMS.some((i) => i.href.startsWith("/settings/"))).toBe(false);
  });
});
