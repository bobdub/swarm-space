/**
 * React takes the whole page away when something throws outside every error
 * boundary: only the dark background is left, every connection and call ends,
 * and nothing says why until the page is refreshed. Two boundaries keep that
 * from happening outside the screens, which have AppScreenErrorBoundary.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { describeScreenError } from "@/components/routing/AppScreenErrorBoundary";

/** Around one part that works in the background: when it fails, only that part stops. */
export class BackgroundPart extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[App] ${this.props.name} stopped; the rest goes on`, error, info.componentStack);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Around the whole app. It uses nothing the app provides, because that may be what failed. */
export class RootBoundary extends Component<{ children: ReactNode }, { failed: boolean; detail: string | null }> {
  state = { failed: false, detail: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, detail: describeScreenError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[App] The whole page failed", error, info.componentStack);
    this.setState({ detail: describeScreenError(error, info.componentStack) });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
        <div role="alert" className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
          <h1 className="text-xl font-semibold">SWARM stopped working</h1>
          <p className="text-sm text-muted-foreground">Refresh to connect again. Your saved account and content have not been cleared.</p>
          <button type="button" className="rounded-md border border-border px-4 py-2 text-sm" onClick={() => window.location.reload()}>
            Refresh
          </button>
          <details className="w-full text-left text-xs text-muted-foreground">
            <summary className="cursor-pointer text-center">Details</summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2">{this.state.detail}</pre>
          </details>
        </div>
      </main>
    );
  }
}
