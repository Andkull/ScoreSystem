import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = {
  // Told once, so the failure can be remembered past this boundary's life.
  onFailed?: () => void;
  children: ReactNode;
};

type State = { failed: boolean };

// The 3D is decoration: if its chunk doesn't download or it throws while
// drawing, it is taken away and the DOM board, which was there all along,
// carries on. It stays away until the page is reloaded (React keeps a failed
// lazy import).
export class SceneErrorBoundary extends Component<Props, State> {
  readonly state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Said once, for whoever is debugging: the page itself shows nothing
    // wrong. The error object keeps its stack, which tells a failed download
    // from a throw while drawing.
    console.error('3D scene unavailable, showing the still instead until the page is reloaded.', error, info.componentStack);
    this.props.onFailed?.();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
