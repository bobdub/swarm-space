import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackgroundPart, RootBoundary } from "./RootBoundaries";

const Broken = (): JSX.Element => { throw new Error("mining broke"); };

describe("root boundaries", () => {
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it("without them the whole page goes away", () => {
    const root = document.createElement("div");
    expect(() => render(<><p>page</p><Broken /></>, { container: root })).toThrow("mining broke");
    expect(root).toBeEmptyDOMElement();
  });

  it("a background part that fails leaves the page alone", () => {
    render(<RootBoundary><p>page</p><BackgroundPart name="Mining"><Broken /></BackgroundPart></RootBoundary>);
    expect(screen.getByText("page")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says what broke when everything did", () => {
    render(<RootBoundary><p>page</p><Broken /></RootBoundary>);
    expect(screen.getByRole("alert")).toHaveTextContent("mining broke");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });
});
