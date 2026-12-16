import { Component, type ReactNode } from 'react';

// If one page breaks, show a message instead of a blank app. `resetKey`
// (the current address) clears the error when the person moves to another page.
export default class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card empty">
        <h2>This page couldn’t load</h2>
        <p className="muted">{this.state.error.message || 'Something went wrong.'}</p>
        <button onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}
