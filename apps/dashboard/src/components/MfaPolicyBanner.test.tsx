import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MfaPolicyBanner } from "./MfaPolicyBanner";

describe("MfaPolicyBanner", () => {
  it("explains the requirement when setup is required", () => {
    render(<MfaPolicyBanner setupRequired />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your role requires a second factor before you can use Sentrix",
    );
  });

  it("renders nothing otherwise", () => {
    const { container } = render(<MfaPolicyBanner setupRequired={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});
