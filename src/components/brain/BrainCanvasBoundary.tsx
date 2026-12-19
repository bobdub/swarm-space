/**
 * Keeps a failing 3D world from taking the whole Brain page down.
 *
 * Without this, an error thrown by the Canvas (most often "Error creating
 * WebGL context" on a browser without GPU access) reaches the app-wide screen
 * boundary, which replaces the Brain with an error page: the chat, the voice
 * call and an incoming invite all go with it. Here only the 3D view is
 * replaced, and everything drawn on top of it keeps working.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { describeScreenError } from '@/components/routing/AppScreenErrorBoundary';
import { isWebGLContextError } from '@/lib/brain/webglSupport';
import { BrainNoWorldNotice } from '@/components/brain/BrainNoWorldNotice';

interface Props {
  children: ReactNode;
  /** Shown instead of the Brain notice, for small canvases such as avatar previews. */
  fallback?: ReactNode;
}

interface State {
  error: unknown;
  detail: string | null;
}

export class BrainCanvasBoundary extends Component<Props, State> {
  state: State = { error: null, detail: null };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error ?? new Error('Unknown 3D error'), detail: describeScreenError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Brain] 3D world failed; keeping chat and calls open', error, info.componentStack);
    this.setState({ detail: describeScreenError(error, info.componentStack) });
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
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
