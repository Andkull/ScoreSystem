import { Component, type ReactNode } from 'react';

type Props = {
  fallback: ReactNode;
  children: ReactNode;
};

type State = { failed: boolean };

// The 3D is decoration: if its chunk doesn't download or it throws while
// drawing, the still takes its place and the game carries on.
export class SceneErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    // Said once, for whoever is debugging: the page itself shows nothing
    // wrong.
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error('3D scene unavailable, showing the still instead.', reason);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
