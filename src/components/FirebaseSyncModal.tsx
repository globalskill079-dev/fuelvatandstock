import React, { useEffect } from 'react';
import { User } from 'firebase/auth';
import {
  X,
  Database,
  UploadCloud,
  DownloadCloud,
  LogOut,
  LogIn,
  ShieldCheck,
  AlertTriangle,
  ExternalLink,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import {
  CloudPlanSummary,
  UploadSyncResult,
} from '../utils/firebaseSync';
import {
  FIREBASE_CONSOLE_UPGRADE_URL,
  FIREBASE_PRICING_URL,
  firebaseConfig,
} from '../firebase';

interface FirebaseSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  authReady: boolean;
  isSyncing: boolean;
  autoSyncEnabled: boolean;
  onToggleAutoSync: (enabled: boolean) => void;
  planSummary: CloudPlanSummary;
  lastUploadResult: UploadSyncResult | null;
  lastSyncedAt: number | null;
  quotaError: { message: string; isFreeReadUnits: boolean } | null;
  syncError: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onUploadNow: (forceFull?: boolean) => void;
  onPullFromCloud: () => void;
}

export const FirebaseSyncModal: React.FC<FirebaseSyncModalProps> = ({
  isOpen,
  onClose,
  user,
  authReady,
  isSyncing,
  autoSyncEnabled,
  onToggleAutoSync,
  planSummary,
  lastUploadResult,
  lastSyncedAt,
  quotaError,
  syncError,
  onSignIn,
  onSignOut,
  onUploadNow,
  onPullFromCloud,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const totalRows = planSummary.totalSalesCount + planSummary.totalPurchasesCount;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-6 py-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 rounded-xl">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Firebase Cloud Database
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Project: <span className="font-mono">{firebaseConfig.projectId}</span> · Quota-Safe Batched Storage
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Firebase Modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1 text-xs">
          {/* Quota Error Banner */}
          {quotaError && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl p-4 space-y-2 text-rose-900 dark:text-rose-200">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>Firestore Daily Free Quota Reached — Cloud Sync Paused</span>
              </div>
              <p className="leading-relaxed text-[11px]">
                {quotaError.message}. Cloud writes are paused automatically so your app keeps working locally using IndexedDB without blocking. Free tier limits reset the next day (Spark plan limits under Enterprise edition in{' '}
                <a
                  href={FIREBASE_PRICING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold"
                >
                  Firebase Pricing
                </a>
                ).
              </p>
              {quotaError.isFreeReadUnits && (
                <a
                  href={FIREBASE_CONSOLE_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[11px] font-bold underline text-rose-700 dark:text-rose-300"
                >
                  <span>View Database Quota in Firebase Console</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* Non-quota error */}
          {syncError && !quotaError && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl p-3.5 text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <div className="text-[11px] break-words">{syncError}</div>
            </div>
          )}

          {/* Auth Card */}
          <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            {!authReady ? (
              <div className="flex items-center gap-2 text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Checking Firebase session...</span>
              </div>
            ) : user ? (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white font-black flex items-center justify-center shrink-0 text-sm">
                    {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 dark:text-white truncate">
                      {user.displayName || 'Google Account'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {user.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold transition cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <>
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    Sign in with Google to Back Up Database
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Your pumps, SPAS sales, and NOC purchases stay private to your verified Google account.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0b1523] hover:bg-[#132238] dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 font-bold transition cursor-pointer shadow-xs"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign In with Google</span>
                </button>
              </>
            )}
          </div>

          {/* Quota-Safe Architecture Metrics */}
          <div className="bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 font-bold text-emerald-950 dark:text-emerald-200">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Quota-Safe Month-Sharded Storage Active</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              Instead of writing <strong>{totalRows.toLocaleString()}</strong> individual Firestore documents (which would quickly exhaust Spark free daily limits), your registers are packed into{' '}
              <strong>{planSummary.chunkCount}</strong> month-sharded documents (up to 200 rows each) with content-hash delta checking so unchanged months cost{' '}
              <strong>0 writes</strong> and startup checks use only <strong>1 manifest read</strong>.
            </p>
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="bg-white/80 dark:bg-slate-900/80 border border-emerald-200/70 dark:border-emerald-900/50 rounded-xl p-2.5">
                <div className="text-[10px] uppercase font-bold text-slate-500">Local Records</div>
                <div className="text-sm font-black font-mono text-slate-900 dark:text-white">
                  {totalRows.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-500">{planSummary.stationCount} pump(s)</div>
              </div>
              <div className="bg-white/80 dark:bg-slate-900/80 border border-emerald-200/70 dark:border-emerald-900/50 rounded-xl p-2.5">
                <div className="text-[10px] uppercase font-bold text-slate-500">Firestore Chunks</div>
                <div className="text-sm font-black font-mono text-emerald-700 dark:text-emerald-400">
                  {planSummary.chunkCount}
                </div>
                <div className="text-[10px] text-slate-500">~{planSummary.chunkCount + planSummary.stationCount + 1} max docs</div>
              </div>
              <div className="bg-white/80 dark:bg-slate-900/80 border border-emerald-200/70 dark:border-emerald-900/50 rounded-xl p-2.5">
                <div className="text-[10px] uppercase font-bold text-slate-500">Pending Delta Writes</div>
                <div className="text-sm font-black font-mono text-indigo-700 dark:text-indigo-400">
                  {planSummary.estimatedDirtyWrites}
                </div>
                <div className="text-[10px] text-slate-500">Changed chunks only</div>
              </div>
            </div>
          </div>

          {/* Sync Actions */}
          {user && (
            <div className="space-y-3">
              <label className="flex items-center justify-between p-3 rounded-2xl border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    Auto-Sync Changed Months in Background
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Debounced (5s) delta upload — writes only modified chunks when SPAS/NOC data changes
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => onToggleAutoSync(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600 cursor-pointer"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => onUploadNow(false)}
                  className="py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
                >
                  {isSyncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
                  <span>Upload / Sync Changed Data</span>
                </button>

                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={onPullFromCloud}
                  className="py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-slate-900 dark:text-white font-bold flex items-center justify-center gap-2 transition cursor-pointer border border-slate-200 dark:border-slate-700"
                >
                  <DownloadCloud className="w-4 h-4" />
                  <span>Restore / Merge from Cloud</span>
                </button>
              </div>

              {(lastUploadResult || lastSyncedAt) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                  <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {lastUploadResult
                        ? `Uploaded ${lastUploadResult.uploadedChunks} changed chunk(s) & ${lastUploadResult.uploadedStations} station(s); skipped ${lastUploadResult.skippedUnchangedChunks} unchanged.`
                        : 'Database synchronized.'}
                    </span>
                  </div>
                  {lastSyncedAt && (
                    <span>Last sync: {new Date(lastSyncedAt).toLocaleTimeString()}</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 shrink-0">
          {user && (
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => onUploadNow(true)}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50 cursor-pointer"
            >
              Force Full Re-Upload ({planSummary.chunkCount} chunks)
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto bg-[#0c192c] hover:bg-[#132540] text-white px-5 py-2 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
