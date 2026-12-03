import React from 'react';
import { AlertTriangle, RotateCcw, ExternalLink } from 'lucide-react';
import { FIREBASE_CONSOLE_UPGRADE_URL, FIREBASE_PRICING_URL } from '../firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isQuotaError: boolean;
  isFreeReadUnits: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isQuotaError: false,
      isFreeReadUnits: false,
    };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const raw = error instanceof Error ? error.message : String(error || 'Unexpected error');
    const lower = raw.toLowerCase();
    const isFreeReadUnits = lower.includes('free daily read units per project');
    const isQuotaError =
      lower.includes('quota exceeded') ||
      lower.includes('resource-exhausted') ||
      isFreeReadUnits;

    let display = raw;
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.error) {
        display = `${parsed.error}${parsed.path ? ` (${parsed.operationType || 'op'} on ${parsed.path})` : ''}`;
      }
    } catch {
      // Plain error text
    }

    return {
      hasError: true,
      errorMessage: display,
      isQuotaError,
      isFreeReadUnits,
    };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3 text-amber-400">
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">
                {this.state.isQuotaError ? 'Firestore Daily Free Quota Reached' : 'Application Recovery'}
              </h1>
              <p className="text-xs text-slate-400">
                Your local IndexedDB fuel and VAT registers remain safely stored on this device.
              </p>
            </div>
          </div>

          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 text-xs text-slate-300 font-mono break-words">
            {this.state.errorMessage}
          </div>

          {this.state.isQuotaError && (
            <div className="text-xs text-slate-300 space-y-2 leading-relaxed">
              <p>
                Firebase free Spark quota resets automatically the next day. Detailed limits are available under the Spark plan column in the Enterprise edition section of{' '}
                <a
                  href={FIREBASE_PRICING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 underline"
                >
                  Cloud Firestore Pricing
                </a>
                .
              </p>
              {this.state.isFreeReadUnits && (
                <a
                  href={FIREBASE_CONSOLE_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-semibold underline"
                >
                  <span>Open Firestore Database in Firebase Console</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reload Application</span>
          </button>
        </div>
      </div>
    );
  }
}
