import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApprovalNotice } from "./ApprovalNotice";
import { approvalNotice, isApprovalPending } from "@/lib/approvals";

const BODY = {
  approval_required: true as const,
  approval_id: "abc-123",
  message: "Deploy needs approval.",
};

describe("ApprovalNotice", () => {
  it("shows the message, waiting text and a deep link", () => {
    render(<ApprovalNotice body={BODY} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Deploy needs approval. Waiting for approval.",
    );
    expect(screen.getByRole("link")).toHaveAttribute("href", "/approvals?id=abc-123");
  });

  it("isApprovalPending only matches the approval-required body", () => {
    expect(isApprovalPending(BODY)).toBe(true);
    expect(isApprovalPending({ deployment_id: "d" })).toBe(false);
    expect(isApprovalPending(null)).toBe(false);
    expect(approvalNotice({ ...BODY, message: "" })).toMatch(/Waiting for approval\.$/);
  });
});
