import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AppScreenErrorBoundary } from "../AppScreenErrorBoundary";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function BrokenScreen(): never { throw new Error("screen failed"); }

function RoutedScreen() {
  const location = useLocation();
  return (
    <AppScreenErrorBoundary resetKey={location.key}>
      <Routes>
        <Route path="/brain" element={<BrokenScreen />} />
        <Route path="/explore" element={<p>Explore content</p>} />
      </Routes>
    </AppScreenErrorBoundary>
  );
}

describe("AppScreenErrorBoundary", () => {
  it("recovers through navigation after a screen crash without unmounting its parent", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const unmounted = vi.fn();
    // The providers live outside the screen boundary in App.
    const mounted = vi.fn();
    function Parent() {
      useEffect(() => { mounted(); return unmounted; }, []);
      return <RoutedScreen />;
    }
    render(<MemoryRouter initialEntries={["/brain"]}><Parent /></MemoryRouter>);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Return to Explore" }));
    expect(screen.getByText("Explore content")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
  });

  it("retries a transient failure without reloading or clearing device storage", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = true;
    function Flaky() { if (broken) throw new Error("transient"); return <p>Recovered</p>; }
    localStorage.setItem("screen-regression-sentinel", "kept");
    render(<MemoryRouter><AppScreenErrorBoundary resetKey="one"><Flaky /></AppScreenErrorBoundary></MemoryRouter>);
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Recovered")).toBeInTheDocument();
    expect(localStorage.getItem("screen-regression-sentinel")).toBe("kept");
    localStorage.removeItem("screen-regression-sentinel");
  });

  it("shows what broke under Details so a screenshot can report it", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<MemoryRouter initialEntries={["/brain"]}><RoutedScreen /></MemoryRouter>);
    expect(screen.getByText("Details")).toBeInTheDocument();
    expect(screen.getByText(/Error: screen failed/)).toBeInTheDocument();
  });
});
