import { Component, type ErrorInfo, type ReactNode } from 'react';

type FallbackRender = (error: Error, retry: () => void) => ReactNode;

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Shown instead of the children once one of them throws while rendering */
  fallback: ReactNode | FallbackRender;
  /** The children are retried whenever one of these values changes */
  resetKeys?: readonly unknown[];
  onError?: (error: Error) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Keeps a rendering error from unmounting the whole app. React drops the root on the first
 * uncaught exception, which leaves a blank page with no way back except a reload.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    // React already reports the error and its component stack to the console
    this.props.onError?.(error);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && !sameResetKeys(this.props.resetKeys, prevProps.resetKeys)) {
      this.setState({ error: null });
    }
  }

  retry = (): void => this.setState({ error: null });

  render(): ReactNode {
    const { error } = this.state;
    if (error) {
      const { fallback } = this.props;
      return typeof fallback === 'function' ? fallback(error, this.retry) : fallback;
    }
    return this.props.children;
  }
}

function sameResetKeys(a: readonly unknown[] = [], b: readonly unknown[] = []): boolean {
  return a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
}
