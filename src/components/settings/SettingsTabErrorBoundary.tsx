/**
 * SettingsTabErrorBoundary — keeps one broken Settings tab from blanking the app.
 *
 * Without a boundary, a render exception inside any tab panel bubbles up and
 * unmounts the whole React tree in #root. This catches it locally, shows an
 * inline notice with a retry button, and leaves the tab bar and navigation intact.
 */
import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  /** Human label for the tab, used in the fallback message and logs. */
  label: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
  nonce: number;
}

export class SettingsTabErrorBoundary extends Component<Props, State> {
  state: State = { error: null, nonce: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[Settings:${this.props.label}] tab crashed`, error, info?.componentStack);
  }

  private reset = () => {
    this.setState((s) => ({ error: null, nonce: s.nonce + 1 }));
  };

  render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="flex flex-col items-center gap-3 rounded-3xl border border-destructive/40 bg-destructive/5 p-6 text-center"
        >
          <AlertTriangle className="h-6 w-6 text-destructive" />
          <p className="text-sm text-foreground/80">
            The {this.props.label} settings hit an error. The rest of Settings still works.
          </p>
          <code className="max-w-full overflow-hidden text-ellipsis text-xs text-destructive/80">
            {this.state.error.message}
          </code>
          <Button type="button" size="sm" variant="outline" onClick={this.reset} className="gap-1">
            <RotateCcw className="h-3 w-3" />
            Try again
          </Button>
        </div>
      );
    }
    // Keyed Fragment so a retry remounts the panel while keeping children as
    // direct children of TabsContent (its space-y-* spacing still applies).
    return <Fragment key={this.state.nonce}>{this.props.children}</Fragment>;
  }
}

export default SettingsTabErrorBoundary;
