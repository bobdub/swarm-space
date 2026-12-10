import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  resetKey: string;
  children: ReactNode;
}

/** Keep providers alive when a page or its departing scene throws. */
export class AppScreenErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[AppScreen] Screen failed", error, info.componentStack);
  }

  componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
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
            <Button type="button" variant="outline" onClick={() => this.setState({ failed: false })}>
              <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
            <Button asChild><Link to="/explore">Return to Explore</Link></Button>
          </div>
        </div>
      </main>
    );
  }
}