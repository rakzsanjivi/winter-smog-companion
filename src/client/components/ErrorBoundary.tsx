import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : 'An unexpected rendering error occurred.';
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    // Error state is surfaced cleanly in the UI fallback.
  }

  private handleReset = (): void => {
    if (typeof window !== 'undefined') {
      window.location.assign('/');
    }
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="app-shell">
          <main id="main-content" className="workspace-main" tabIndex={-1}>
            <div className="plan-banner plan-banner--error" role="alert">
              <span className="prose-measure">
                Unable to render this view ({this.state.errorMessage}).
              </span>
              <div className="plan-banner-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={this.handleReset}
                >
                  Return to home workspace
                </button>
              </div>
            </div>
          </main>
        </div>
      );
    }

    return this.props.children;
  }
}
