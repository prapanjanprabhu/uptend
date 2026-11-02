import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SecuritySettings } from "./SecuritySettings";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const CODES = ["aaaaaa-111111", "bbbbbb-222222", "cccccc-333333"];

interface Call {
  path: string;
  method: string;
  body: Record<string, string> | null;
}

function mockApi(initial: Record<string, unknown>, overrides: Record<string, () => Response> = {}) {
  const calls: Call[] = [];
  let status = initial;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ path, method, body: init?.body ? JSON.parse(init.body as string) : null });
      const key = `${method} ${path}`;
      if (overrides[key]) return overrides[key]();
      if (key === "GET /auth/mfa/status") return json(status);
      if (key === "POST /auth/mfa/setup") {
        return json({
          secret: "JBSWY3DPEHPK3PXP",
          otpauth_uri: "otpauth://totp/Healer:ada?secret=JBSWY3DPEHPK3PXP&issuer=Healer",
        });
      }
      if (key === "POST /auth/mfa/enable") {
        status = { enabled: true, setup_required: false, recovery_codes_remaining: 3 };
        return json({ recovery_codes: CODES });
      }
      if (key === "POST /auth/mfa/disable") return json({ message: "ok" });
      if (key === "POST /auth/mfa/recovery-codes") return json({ recovery_codes: CODES });
      return new Response(null, { status: 404 });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SecuritySettings", () => {
  it("shows the policy banner when setup is required", async () => {
    mockApi({ enabled: false, setup_required: true, recovery_codes_remaining: 0 });
    render(<SecuritySettings />);
    expect(
      await screen.findByText(/requires a second factor before you can use Sentrix/),
    ).toBeInTheDocument();
  });

  it("enrols and shows recovery codes exactly once", async () => {
    const calls = mockApi({ enabled: false, setup_required: false, recovery_codes_remaining: 0 });
    render(<SecuritySettings />);

    fireEvent.click(await screen.findByRole("button", { name: "Set up two-step sign-in" }));
    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open in your authenticator app/ })).toHaveAttribute(
      "href",
      expect.stringContaining("otpauth://totp/"),
    );

    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "123 456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and turn on" }));

    const list = await screen.findByRole("list", { name: "Recovery codes" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(calls.find((c) => c.path === "/auth/mfa/enable")?.body).toEqual({ code: "123456" });

    fireEvent.click(screen.getByRole("button", { name: "I have saved these" }));
    await waitFor(() => expect(screen.queryByText("aaaaaa-111111")).not.toBeInTheDocument());
    expect(await screen.findByText("On")).toBeInTheDocument();
  });

  it("shows the server's message for a wrong enrolment code", async () => {
    mockApi(
      { enabled: false, setup_required: false, recovery_codes_remaining: 0 },
      { "POST /auth/mfa/enable": () => json({ detail: "invalid verification code" }, 422) },
    );
    render(<SecuritySettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up two-step sign-in" }));
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and turn on" }));
    expect(await screen.findByText("invalid verification code")).toBeInTheDocument();
  });

  it("turns off two-step sign-in with password and code", async () => {
    const calls = mockApi({ enabled: true, setup_required: false, recovery_codes_remaining: 5 });
    render(<SecuritySettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off two-step sign-in" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.change(within(dialog).getByLabelText("Current code"), {
      target: { value: "654321" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.path === "/auth/mfa/disable")?.body).toEqual({
      password: "pw",
      code: "654321",
    });
  });

  it("explains when the role must keep two-step sign-in", async () => {
    mockApi(
      { enabled: true, setup_required: false, recovery_codes_remaining: 5 },
      {
        "POST /auth/mfa/disable": () =>
          json({ detail: "your role requires two-step sign-in" }, 403),
      },
    );
    render(<SecuritySettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off two-step sign-in" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.change(within(dialog).getByLabelText("Current code"), {
      target: { value: "654321" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));
    expect(await within(dialog).findByText(/role requires two-step/)).toBeInTheDocument();
  });

  it("regenerates recovery codes", async () => {
    mockApi({ enabled: true, setup_required: false, recovery_codes_remaining: 1 });
    render(<SecuritySettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Regenerate recovery codes" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.change(within(dialog).getByLabelText("Current code"), {
      target: { value: "654321" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Regenerate" }));
    expect(await screen.findByRole("list", { name: "Recovery codes" })).toBeInTheDocument();
  });
});
