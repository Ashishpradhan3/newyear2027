import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B0C10] text-[#F4F1EA] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#13151C] border border-white/10 rounded-lg p-8 space-y-4">
            <h1 className="font-display text-3xl font-semibold text-[#D4AF37]">
              Something went wrong
            </h1>
            <p className="text-sm text-[#A09B90] leading-relaxed">
              We hit a snag while processing your request. Please reload the page to continue.
            </p>
            <div className="text-xs font-mono text-[#F4F1EA]/70 bg-[#0B0C10] border border-white/10 rounded p-3 break-all">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 text-sm font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
