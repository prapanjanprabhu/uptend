import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignupForm } from "./SignupForm";

const replace = vi.fn();
const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh }),
}));

function mockFetch() {
  const bodies: Record<string, string>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse((init?.body as string) ?? "{}"));
      return new Response(JSON.stringify({ id: "u1", username: "ada" }), { status: 201 });
    }),
  );
  return bodies;
}

function fillAccount() {
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "Ada" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a strong password" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  replace.mockClear();
});

describe("SignupForm", () => {
  it("signs a solo developer up without asking for an organisation", async () => {
    const bodies = mockFetch();
    render(<SignupForm />);

    expect(screen.getByLabelText(/Just me/)).toBeChecked();
    expect(screen.queryByLabelText("Organisation name")).not.toBeInTheDocument();
    fillAccount();
    expect(screen.getByText("ada's workspace")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(bodies[0]).toEqual({
      username: "Ada",
      email: "ada@example.com",
      password: "a strong password",
      account_type: "solo",
    });
  });

  it("asks a team for its organisation name and sends it", async () => {
    const bodies = mockFetch();
    render(<SignupForm />);

    fireEvent.click(screen.getByLabelText(/A team or company/));
    fillAccount();
    fireEvent.change(screen.getByLabelText("Organisation name"), {
      target: { value: "  Acme Ltd " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(bodies[0]).toMatchObject({
      account_type: "organisation",
      organisation_name: "Acme Ltd",
    });
  });

  it("keeps what was typed before the page's script loaded", async () => {
    const bodies = mockFetch();
    const container = document.createElement("div");
    container.innerHTML = renderToString(<SignupForm />);
    document.body.appendChild(container);
    const field = (name: string) => container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    field("username").value = "Ada";
    field("email").value = "ada@example.com";

    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, <SignupForm />);
    });

    expect(field("username").value).toBe("Ada");
    expect(field("email").value).toBe("ada@example.com");
    expect(screen.getByText("ada's workspace")).toBeInTheDocument();
    fireEvent.change(field("password"), { target: { value: "a strong password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign up" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(bodies[0]).toMatchObject({ username: "Ada", email: "ada@example.com" });
    act(() => root?.unmount());
    container.remove();
  });
});
