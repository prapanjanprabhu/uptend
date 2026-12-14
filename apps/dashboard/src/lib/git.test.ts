import { describe, expect, it } from "vitest";
import { describeGitSource, gitAddressProblem, gitOrigin, shortCommit } from "./git";

describe("gitAddressProblem", () => {
  it("accepts https and plain http without a token", () => {
    expect(gitAddressProblem("https://github.com/acme/shop.git")).toBeNull();
    expect(gitAddressProblem("http://git.local:3000/acme/shop.git")).toBeNull();
    expect(gitAddressProblem("")).toBeNull();
  });

  it("explains addresses the Agent cannot use", () => {
    expect(gitAddressProblem("git@github.com:acme/shop.git")).toMatch(/SSH addresses/);
    expect(gitAddressProblem("ssh://git@github.com/acme/shop.git")).toMatch(/SSH addresses/);
    expect(gitAddressProblem("https://me:tok@github.com/acme/shop.git")).toMatch(
      /access token field/,
    );
    expect(gitAddressProblem("github.com/acme/shop")).toMatch(/https:\/\/ address/);
    expect(gitAddressProblem("file:///srv/shop")).toMatch(/must start with https/);
    expect(gitAddressProblem("https://github.com/acme/shop.git?x=1")).toMatch(/\?/);
    expect(gitAddressProblem("http://git.local/acme/shop.git", true)).toMatch(
      /only sent over https/,
    );
  });
});

describe("gitOrigin", () => {
  it("is scheme and host", () => {
    expect(gitOrigin("https://GitHub.com/acme/shop.git")).toBe("https://github.com");
    expect(gitOrigin("http://git.local:3000/a/b")).toBe("http://git.local:3000");
    expect(gitOrigin("not a url")).toBe("");
  });
});

describe("describeGitSource", () => {
  it("names the repository, branch and folder", () => {
    expect(describeGitSource({ location: "https://github.com/acme/shop.git" })).toBe(
      "github.com/acme/shop.git @ default branch",
    );
    expect(
      describeGitSource({
        location: "https://github.com/acme/shop.git",
        ref: "v2.1.0",
        subdirectory: "web",
      }),
    ).toBe("github.com/acme/shop.git @ v2.1.0, folder web");
  });

  it("shortens commits", () => {
    expect(shortCommit("0123456789abcdef0123456789abcdef01234567")).toBe("0123456789ab");
    expect(shortCommit(null)).toBe("");
  });
});
