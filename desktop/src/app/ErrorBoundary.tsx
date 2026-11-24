// The last line of defence: if any screen throws while drawing, the window shows a calm message with a Reload button
// instead of going blank. Reloading keeps the address, so the person lands where they were.
import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { ErrorState } from '../ui';

interface State {
  failed: boolean;
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    window.speculate?.log('error', `screen error: ${error.message} ${info.componentStack ?? ''}`);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div data-testid="app-error">
        <ErrorState
          message="This screen stopped working. Your work is saved. Reload to carry on."
          retryLabel="Reload"
          onRetry={() => window.location.reload()}
        />
      </div>
    );
  }
}
