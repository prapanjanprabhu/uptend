import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PendingApprovalsBadge } from "./PendingApprovalsBadge";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubCount(count: number) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ count }) });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("PendingApprovalsBadge", () => {
  it("shows the pending count", async () => {
    const fetchMock = stubCount(3);
    render(<PendingApprovalsBadge />);
    expect(await screen.findByText("3")).toBeInTheDocument();
    expect(screen.getByLabelText("3 pending approvals")).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toContain("/approvals/pending-count");
  });

  it("renders nothing when the count is zero", async () => {
    const fetchMock = stubCount(0);
    const { container } = render(<PendingApprovalsBadge />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
