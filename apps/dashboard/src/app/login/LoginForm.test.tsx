import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "./LoginForm";

const replace = vi.fn();
const refresh = vi.fn();
let next: string | null = null;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh }),
  useSearchParams: () => ({ get: (k: string) => (k === "next" ? next : null) }),
}));

const OUT = { id: "u1", username: "ada", roles: ["Administrator"], mfa_setup_required: false };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const mfaStep = () =>
  json({
    id: null,
    username: null,
    roles: [],
    mfa_required: true,
    mfa_token: "tok-1",
    mfa_setup_required: false,
  });
const signedIn = () => json({ ...OUT, mfa_required: false, mfa_token: null });

function mockFetch(handlers: Record<string, () => Response>) {
  const calls: { path: string; body: Record<string, string> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      calls.push({ path, body: JSON.parse((init?.body as string) ?? "{}") });
      return handlers[path]?.() ?? new Response(null, { status: 404 });
    }),
  );
  return calls;
}

function submitPassword() {
  fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "ada" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw-secret-1" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

async function enterCode(value: string) {
  fireEvent.change(await screen.findByLabelText("Verification code"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));
}

beforeEach(() => {
  replace.mockClear();
  refresh.mockClear();
  next = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LoginForm", () => {
  it("signs in directly without a second factor", async () => {
    next = "/servers";
    mockFetch({ "/auth/login": signedIn });
    render(<LoginForm />);
    submitPassword();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/servers"));
  });

  it("shows the generic error for bad passwords", async () => {
    mockFetch({ "/auth/login": () => json({ detail: "x" }, 401) });
    render(<LoginForm />);
    submitPassword();
    expect(await screen.findByText("Invalid username or password.")).toBeInTheDocument();
  });

  it("goes password -> code step -> verified and redirects to next", async () => {
    next = "/deployments";
    const calls = mockFetch({ "/auth/login": mfaStep, "/auth/mfa/verify": signedIn });
    render(<LoginForm />);
    submitPassword();

    const field = await screen.findByLabelText("Verification code");
    expect(field).toHaveAttribute("autocomplete", "one-time-code");
    expect(field).toHaveAttribute("inputmode", "numeric");
    await waitFor(() => expect(field).toHaveFocus());

    await enterCode("123 456");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/deployments"));
    const verify = calls.find((c) => c.path === "/auth/mfa/verify");
    expect(verify?.body).toEqual({ mfa_token: "tok-1", code: "123456" });
  });

  it("accepts a recovery code", async () => {
    const calls = mockFetch({ "/auth/login": mfaStep, "/auth/mfa/verify": signedIn });
    render(<LoginForm />);
    submitPassword();
    await enterCode("A1B2C3-D4E5F6");
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(calls.find((c) => c.path === "/auth/mfa/verify")?.body.code).toBe("a1b2c3-d4e5f6");
  });

  it("shows an error for a wrong code and stays on the code step", async () => {
    mockFetch({
      "/auth/login": mfaStep,
      "/auth/mfa/verify": () => json({ detail: "invalid verification code" }, 401),
    });
    render(<LoginForm />);
    submitPassword();
    await enterCode("000000");
    expect(await screen.findByText(/code is not valid/)).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Verification code")).toBeInTheDocument();
  });

  it("shows the lock-out message on 429", async () => {
    mockFetch({
      "/auth/login": mfaStep,
      "/auth/mfa/verify": () =>
        json({ detail: "too many wrong codes — try again in a few minutes" }, 429),
    });
    render(<LoginForm />);
    submitPassword();
    await enterCode("000000");
    expect(await screen.findByText(/too many wrong codes/)).toBeInTheDocument();
  });

  it("returns to the password step when the sign-in expired", async () => {
    mockFetch({
      "/auth/login": mfaStep,
      "/auth/mfa/verify": () =>
        json({ detail: "sign-in expired — enter your password again" }, 401),
    });
    render(<LoginForm />);
    submitPassword();
    await enterCode("000000");
    expect(await screen.findByText(/Sign-in expired/)).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.queryByLabelText("Verification code")).not.toBeInTheDocument();
  });

  it("sends users who must enrol to the security page", async () => {
    next = "/servers";
    mockFetch({
      "/auth/login": () =>
        json({ ...OUT, mfa_required: false, mfa_token: null, mfa_setup_required: true }),
    });
    render(<LoginForm />);
    submitPassword();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/settings/security"));
  });
});
