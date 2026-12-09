import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SettingsTabErrorBoundary } from "../SettingsTabErrorBoundary";

let shouldThrow = true;
function Flaky() {
  if (shouldThrow) throw new Error("boom");
  return <p>panel ok</p>;
}

describe("SettingsTabErrorBoundary", () => {
  it("contains a crashing tab and recovers on retry", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    shouldThrow = true;
    render(
      <div>
        <nav>tabs still here</nav>
        <SettingsTabErrorBoundary label="Security">
          <Flaky />
        </SettingsTabErrorBoundary>
      </div>,
    );
    expect(screen.getByText("tabs still here")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Security");
    expect(screen.getByText("boom")).toBeTruthy();

    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(screen.getByText("panel ok")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    spy.mockRestore();
  });
});
