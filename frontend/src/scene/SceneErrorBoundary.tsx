import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = {
  fallback: ReactNode;
  children: ReactNode;
};

type State = { failed: boolean };

// The 3D is decoration: if its chunk doesn't download or it throws while
// drawing, the still takes its place and the game carries on. It stays on
// the still until the page is reloaded (React keeps a failed lazy import).
export class SceneErrorBoundary extends Component<Props, State> {
  readonly state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Said once, for whoever is debugging: the page itself shows nothing
    // wrong. The error object keeps its stack, which tells a failed download
    // from a throw while drawing.
    console.error('3D scene unavailable, showing the still instead.', error, info.componentStack);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
