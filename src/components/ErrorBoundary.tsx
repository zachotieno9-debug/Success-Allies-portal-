import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected error occurred.' };
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      if (
        /failed to fetch dynamically imported module|importing a module script failed|chunkloaderror|invalid hook call|reading 'usestate'|reading 'useeffect'|reading 'useref'/i.test(
          friendly
        )
      ) {
        friendly =
          'A fresh portal update was loaded on the server. Tap "Reload Portal" below to refresh your session cleanly.';
      } else {
        try {
          const parsed = JSON.parse(this.state.message);
          if (parsed && parsed.error && parsed.path) {
            friendly = `Access or database error on "${parsed.path}" (${parsed.operationType}): ${parsed.error}`;
          }
        } catch {
          // Non-JSON error message
        }
      }

      return (
        <div className="min-h-screen bg-[#FAFAF8] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-[#DCE5DC] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-700">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-lg font-semibold">Portal Notice</h1>
            </div>
            <p className="text-sm text-[#4B5E52] leading-relaxed break-words">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0E6B38] text-white text-sm font-medium hover:bg-[#0B572D] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Reload Portal
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
