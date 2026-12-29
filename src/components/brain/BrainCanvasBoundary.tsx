/**
 * Keeps a failing 3D world from taking the whole Brain page down.
 *
 * Without this, an error thrown by the Canvas (most often "Error creating
 * WebGL context" on a browser without GPU access) reaches the app-wide screen
 * boundary, which replaces the Brain with an error page: the chat, the voice
 * call and an incoming invite all go with it. Here only the 3D view is
 * replaced, and everything drawn on top of it keeps working.
 *
 * It also brings the 3D view back when its graphics are lost. Usually the
 * browser restores them itself. After the graphics process failed more than
 * once in a short time, Chromium gives them back to no canvas that lost them,
 * and the world stayed blank until the page was refreshed, which ended calls.
 * A new canvas does get them, once the browser allows 3D again.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { describeScreenError } from '@/components/routing/AppScreenErrorBoundary';
import { detectWebGLSupport, isWebGLContextError } from '@/lib/brain/webglSupport';
import { BrainNoWorldNotice } from '@/components/brain/BrainNoWorldNotice';

/** How long the browser gets to restore the graphics itself. */
export const RESTORE_WAIT_MS = 4_000;
/** How often to ask whether 3D is allowed again. Chromium refuses it for up to two minutes. */
export const RETRY_EVERY_MS = 5_000;

interface Props {
  children: ReactNode;
  /** Shown instead of the Brain notice, for small canvases such as avatar previews. */
  fallback?: ReactNode;
}

interface State {
  error: unknown;
  detail: string | null;
  /** The graphics were lost and did not come back. */
  lost: boolean;
}

export class BrainCanvasBoundary extends Component<Props, State> {
  state: State = { error: null, detail: null, lost: false };
  /** Canvases waiting for their graphics, each with the timer that gives up on it. */
  private waiting = new Map<EventTarget, ReturnType<typeof setTimeout>>();
  private retry: ReturnType<typeof setInterval> | undefined;

  private onLost = ({ target }: Event) => {
    if (!target || this.waiting.has(target)) return;
    this.waiting.set(target, setTimeout(() => this.giveUp(), RESTORE_WAIT_MS));
  };

  private onRestored = ({ target }: Event) => {
    if (!target) return;
    clearTimeout(this.waiting.get(target));
    this.waiting.delete(target);
  };

  private giveUp() {
    this.stopWaiting();
    console.warn('[Brain] The browser did not restore the 3D graphics; making a new canvas');
    this.setState({ lost: true });
    this.retry = setInterval(() => {
      if (!detectWebGLSupport()) return;
      this.stopWaiting();
      this.setState({ lost: false });
    }, RETRY_EVERY_MS);
  }

  private stopWaiting() {
    this.waiting.forEach((timer) => clearTimeout(timer));
    this.waiting.clear();
    clearInterval(this.retry);
  }

  // These events don't bubble, but an element around the canvas can catch them on their way down. A canvas that is taken away
  // gives its graphics up a moment later, still inside this element, and that is no loss to mend.
  private around: HTMLDivElement | null = null;
  private hold = (element: HTMLDivElement | null) => {
    this.around?.removeEventListener('webglcontextlost', this.onLost, true);
    this.around?.removeEventListener('webglcontextrestored', this.onRestored, true);
    this.around = element;
    element?.addEventListener('webglcontextlost', this.onLost, true);
    element?.addEventListener('webglcontextrestored', this.onRestored, true);
  };

  componentWillUnmount() {
    this.stopWaiting();
  }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error ?? new Error('Unknown 3D error'), detail: describeScreenError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Brain] 3D world failed; keeping chat and calls open', error, info.componentStack);
    this.setState({ detail: describeScreenError(error, info.componentStack) });
  }

  render() {
    if (!this.state.error && !this.state.lost) return <div ref={this.hold} style={{ display: 'contents' }}>{this.props.children}</div>;
    if (this.props.fallback !== undefined) return this.props.fallback;
    if (!this.state.error) return <BrainNoWorldNotice reason="lost" />;
    const noWebGL = isWebGLContextError(this.state.error);
    return (
      <BrainNoWorldNotice
        reason={noWebGL ? 'no-webgl' : 'crashed'}
        detail={this.state.detail}
        onRetry={noWebGL ? undefined : () => this.setState({ error: null, detail: null })}
      />
    );
  }
}
