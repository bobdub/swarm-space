import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  resetKey: string;
  children: ReactNode;
}

/** Keep providers alive when a page or its departing scene throws. */
interface State {
  failed: boolean;
  /** What broke, shown under "Details" so a screenshot is enough to report it. */
  detail: string | null;
}

/** First lines of the error and of the component stack: enough to find the cause. */
export function describeScreenError(error: unknown, componentStack?: string | null): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const stack = error instanceof Error && error.stack
    ? error.stack.split("\n").slice(1, 4).map((line) => line.trim()).join("\n")
    : "";
  const components = (componentStack ?? "")
    .split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 4).join("\n");
  return [message, stack, components].filter(Boolean).join("\n").slice(0, 1200);
}

export class AppScreenErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, detail: null };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failed: true, detail: describeScreenError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[AppScreen] Screen failed", error, info.componentStack);
    this.setState({ detail: describeScreenError(error, info.componentStack) });
  }

  componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false, detail: null });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
        <div role="alert" className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
          <AlertTriangle className="h-8 w-8 text-destructive" aria-hidden="true" />
          <h1 className="text-xl font-semibold">This screen couldn’t open</h1>
          <p className="text-sm text-muted-foreground">Try again or return to Explore. Your saved account and content have not been cleared.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="outline" onClick={() => this.setState({ failed: false, detail: null })}>
              <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
            <Button asChild><Link to="/explore">Return to Explore</Link></Button>
          </div>
          {this.state.detail && (
            <details className="w-full text-left text-xs text-muted-foreground">
              <summary className="cursor-pointer text-center">Details</summary>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2">{this.state.detail}</pre>
            </details>
          )}
        </div>
      </main>
    );
  }
}