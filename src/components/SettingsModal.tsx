import React, { useState, useEffect } from 'react';
import { Company } from '../types';
import { AppTheme } from './TopHeader';
import { downloadSpasExtensionZip } from '../utils/spasExtensionPack';
import { 
  X, 
  Palette, 
  Building2, 
  RotateCcw, 
  Check, 
  ExternalLink,
  Settings2,
  Calendar,
  RefreshCw,
  Server,
  Eye,
  EyeOff,
  Copy,
  Save,
  ClipboardPaste,
  Puzzle,
  Database
} from 'lucide-react';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: AppTheme;
  onChangeTheme: (theme: AppTheme) => void;
  companies: Company[];
  activeCompany: Company;
  onSelectCompany: (id: string) => void;
  onOpenAddStation: () => void;
  onEditStation?: (company: Company) => void;
  onSaveStation?: (company: Company) => void;
  onOpenSalesImport?: () => void;
  onOpenCalendarModal?: () => void;
  onPullRemotePumps?: () => void;
  onOpenCloudSync?: () => void;
  firebaseEmail?: string | null;
  onResetData: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  theme,
  onChangeTheme,
  companies,
  activeCompany,
  onSelectCompany,
  onOpenAddStation,
  onEditStation,
  onSaveStation,
  onOpenSalesImport,
  onOpenCalendarModal,
  onPullRemotePumps,
  onOpenCloudSync,
  firebaseEmail,
  onResetData,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);
  const [softwareUrl, setSoftwareUrl] = useState(activeCompany.softwareHostUrl || '');
  const [softwareUser, setSoftwareUser] = useState(activeCompany.softwareUsername || '');
  const [softwarePass, setSoftwarePass] = useState(activeCompany.softwarePassword || '');
  const [showSoftwarePass, setShowSoftwarePass] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [savedPortalNotice, setSavedPortalNotice] = useState(false);

  useEffect(() => {
    setSoftwareUrl(activeCompany.softwareHostUrl || '');
    setSoftwareUser(activeCompany.softwareUsername || '');
    setSoftwarePass(activeCompany.softwarePassword || '');
    setSavedPortalNotice(false);
  }, [activeCompany.id, activeCompany.softwareHostUrl, activeCompany.softwareUsername, activeCompany.softwarePassword, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmReset(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleCopy = (label: string, val: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const handleSavePortalCredentials = () => {
    if (!onSaveStation || !activeCompany.id) return;
    onSaveStation({
      ...activeCompany,
      softwareLinked: Boolean(softwareUrl.trim()),
      softwareHostUrl: softwareUrl.trim(),
      softwareUsername: softwareUser.trim(),
      softwarePassword: softwarePass.trim(),
    });
    setSavedPortalNotice(true);
    setTimeout(() => setSavedPortalNotice(false), 2500);
  };

  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-xl w-full max-h-[90vh] flex flex-col shadow-2xl relative overflow-hidden"
      >
        {/* Header (Pinned) */}
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-6 py-4 shrink-0 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 rounded-xl">
              <Palette className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Application Settings & Preferences
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configure visual theme, petrol pump stations, and Nepal IRD norms
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 space-y-6 overflow-y-auto flex-1">

        {/* Section 0: Software Sales VAT Register Link & Login */}
        {activeCompany.id && (
          <div className="bg-[#f0f9ff] dark:bg-sky-950/25 border-2 border-[#bae6fd] dark:border-sky-800/60 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-200/70 dark:border-sky-800/50 pb-2.5">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <div>
                  <span className="text-xs font-black uppercase tracking-wider text-sky-950 dark:text-sky-200 block">
                    Sales VAT Register Portal Link &amp; Software Login
                  </span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Active Pump: <strong className="text-slate-900 dark:text-white">{activeCompany.name}</strong>
                  </span>
                </div>
              </div>
              {softwareUrl.trim() && (
                <a
                  href={softwareUrl.trim().startsWith('http') ? softwareUrl.trim() : `http://${softwareUrl.trim()}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold transition shadow-xs"
                >
                  <span>Open Portal Link</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Sales VAT Register Portal URL
              </label>
              <input
                type="url"
                value={softwareUrl}
                onChange={(e) => setSoftwareUrl(e.target.value)}
                placeholder="http://spas.taradigitalsolution.com.np:1176/phatkeshworioilstoreui/ft/irdcompliance/salesvatregister"
                className="w-full bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Software Username
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={softwareUser}
                    onChange={(e) => setSoftwareUser(e.target.value)}
                    placeholder="admin"
                    className="w-full bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 rounded-xl pl-3 pr-9 py-2 text-xs font-mono font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopy('user', softwareUser)}
                    title="Copy username"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-sky-600 p-1 cursor-pointer"
                  >
                    {copiedField === 'user' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Software Password
                </label>
                <div className="relative">
                  <input
                    type={showSoftwarePass ? 'text' : 'password'}
                    value={softwarePass}
                    onChange={(e) => setSoftwarePass(e.target.value)}
                    placeholder="Password"
                    className="w-full bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 rounded-xl pl-3 pr-16 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowSoftwarePass(!showSoftwarePass)}
                      title={showSoftwarePass ? 'Hide password' : 'Show password'}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 cursor-pointer"
                    >
                      {showSoftwarePass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy('pass', softwarePass)}
                      title="Copy password"
                      className="text-slate-400 hover:text-sky-600 p-1 cursor-pointer"
                    >
                      {copiedField === 'pass' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                {onSaveStation && (
                  <button
                    type="button"
                    onClick={handleSavePortalCredentials}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-bold transition cursor-pointer"
                  >
                    {savedPortalNotice ? <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-slate-950" /> : <Save className="w-3.5 h-3.5" />}
                    <span>{savedPortalNotice ? 'Portal Credentials Saved' : 'Save Portal Link & Login'}</span>
                  </button>
                )}
              </div>

              {onOpenSalesImport && (
                <button
                  type="button"
                  onClick={onOpenSalesImport}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Paste / Import Copied Sales Data</span>
                </button>
              )}
            </div>

            <div className="pt-2.5 border-t border-sky-200/70 dark:border-sky-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
                <strong className="text-sky-950 dark:text-sky-200 block">Auto-Login, Open Sales Register &amp; Catch Excel (v2.2.9)</strong>
                Load in <code>chrome://extensions</code> (Developer Mode → Load unpacked), then refresh this AutoVAT page once (F5) so the extension auto-logs into SPAS, opens Sales VAT Register, and syncs from the 1st of the running Nepali month.
              </div>
              <button
                type="button"
                onClick={downloadSpasExtensionZip}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold transition shadow-xs shrink-0 cursor-pointer"
              >
                <Puzzle className="w-3.5 h-3.5" />
                <span>Download Extension (.zip)</span>
              </button>
            </div>
          </div>
        )}

        {/* Section 1: Color Theme Selector */}
        <div className="space-y-3">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Visual Theme Selection
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              onClick={() => onChangeTheme('blue-light')}
              className={`p-3 rounded-2xl border text-left transition flex flex-col justify-between ${
                theme === 'blue-light'
                  ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white">Subtle Blue-Grey</span>
                {theme === 'blue-light' && <Check className="w-4 h-4 text-indigo-600" />}
              </div>
              <div className="flex gap-1.5 mt-1">
                <div className="w-4 h-4 rounded-full bg-[#0b1523]" />
                <div className="w-4 h-4 rounded-full bg-[#f1f5f9]" />
                <div className="w-4 h-4 rounded-full bg-[#f4f7fc]" />
              </div>
              <span className="text-[10px] text-slate-500 mt-2">Exact match to software screenshots</span>
            </button>

            <button
              onClick={() => onChangeTheme('grey-light')}
              className={`p-3 rounded-2xl border text-left transition flex flex-col justify-between ${
                theme === 'grey-light'
                  ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white">Grey & White</span>
                {theme === 'grey-light' && <Check className="w-4 h-4 text-indigo-600" />}
              </div>
              <div className="flex gap-1.5 mt-1">
                <div className="w-4 h-4 rounded-full bg-[#27272a]" />
                <div className="w-4 h-4 rounded-full bg-[#ffffff]" />
                <div className="w-4 h-4 rounded-full bg-[#f4f4f5]" />
              </div>
              <span className="text-[10px] text-slate-500 mt-2">Classic light high-contrast layout</span>
            </button>

            <button
              onClick={() => onChangeTheme('dark')}
              className={`p-3 rounded-2xl border text-left transition flex flex-col justify-between ${
                theme === 'dark'
                  ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white">Dark Slate</span>
                {theme === 'dark' && <Check className="w-4 h-4 text-indigo-600" />}
              </div>
              <div className="flex gap-1.5 mt-1">
                <div className="w-4 h-4 rounded-full bg-[#020617]" />
                <div className="w-4 h-4 rounded-full bg-[#0f172a]" />
                <div className="w-4 h-4 rounded-full bg-[#1e293b]" />
              </div>
              <span className="text-[10px] text-slate-500 mt-2">Low-light dark environment</span>
            </button>
          </div>
        </div>

        {/* Section 2: Statutory Norms Display */}
        <div className="space-y-3">
          <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Statutory Rates & Norms (Inland Revenue Department & NOC)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-500 block text-[10px] uppercase font-bold">Standard VAT Rate</span>
              <span className="text-base font-black text-slate-900 dark:text-white font-mono">13.0%</span>
              <span className="block text-[10px] text-slate-400 mt-0.5">Taxable = Gross / 1.13</span>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-500 block text-[10px] uppercase font-bold">Petrol (MS) Shortage</span>
              <span className="text-base font-black text-teal-600 font-mono">0.88%</span>
              <span className="block text-[10px] text-slate-400 mt-0.5">Allowable evaporation norm</span>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-500 block text-[10px] uppercase font-bold">Diesel (HSD) Shortage</span>
              <span className="text-base font-black text-amber-600 font-mono">0.605%</span>
              <span className="block text-[10px] text-slate-400 mt-0.5">Working shortage rate</span>
            </div>
          </div>

          {onOpenCalendarModal && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCalendarModal();
              }}
              className="w-full flex items-center justify-between p-3 bg-indigo-50/50 hover:bg-indigo-50 dark:bg-indigo-950/30 dark:hover:bg-indigo-950/50 border border-indigo-200/80 dark:border-indigo-800/60 rounded-xl text-xs font-semibold text-indigo-950 dark:text-indigo-200 transition group"
            >
              <div className="flex items-center gap-2.5">
                <Calendar className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <div className="text-left">
                  <span className="font-bold block">View Official Nepal BS ↔ AD Date Mapping (FY 2083-084)</span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 font-normal">
                    12-Month IRD/NOC statutory calendar: Shrawan 2083 to Ashad 2084 (32 Days)
                  </span>
                </div>
              </div>
              <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 group-hover:translate-x-0.5 transition-transform">
                Open Table →
              </span>
            </button>
          )}
        </div>

        {/* Section 3: Active Pump Management */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              Registered Petrol Pumps ({companies.length})
            </label>
            <button
              onClick={() => {
                onClose();
                onOpenAddStation();
              }}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-bold"
            >
              + Add New Pump
            </button>
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {companies.map((c) => (
              <div
                key={c.id}
                onClick={() => onSelectCompany(c.id)}
                className={`p-2.5 rounded-xl border flex items-center justify-between text-xs cursor-pointer transition ${
                  c.id === activeCompany.id
                    ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40 font-bold'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Building2 className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-slate-900 dark:text-white">{c.name}</span>
                  <span className="text-[11px] text-[#f59e0b] font-mono font-semibold">PAN: {c.pan}</span>
                </div>
                <div className="flex items-center gap-2">
                  {c.id === activeCompany.id && (
                    <span className="text-[10px] bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 px-2 py-0.5 rounded font-black">
                      ACTIVE
                    </span>
                  )}
                  {onEditStation && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClose();
                        onEditStation(c);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700"
                      title="Edit NOC Portal Login & Software Credentials"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {onPullRemotePumps && (
            <button
              type="button"
              onClick={() => {
                onPullRemotePumps();
                onClose();
              }}
              className="w-full flex items-center justify-between p-2.5 bg-amber-50/70 hover:bg-amber-100/80 dark:bg-amber-950/30 dark:hover:bg-amber-950/50 border border-amber-300 dark:border-amber-700/80 rounded-xl text-xs font-bold text-amber-950 dark:text-amber-200 transition group shadow-xs"
            >
              <div className="flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 group-hover:rotate-180 transition-transform duration-500" />
                <span>Pull 5 Petrol Pumps & Logins from pumpvat-stock.ai.studio</span>
              </div>
              <span className="text-[10px] bg-amber-200/80 dark:bg-amber-900/60 px-2 py-0.5 rounded text-amber-900 dark:text-amber-200 font-mono font-bold">
                5 Stations
              </span>
            </button>
          )}

          {onOpenCloudSync && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCloudSync();
              }}
              className="w-full flex items-center justify-between p-3 bg-emerald-50/70 hover:bg-emerald-100/70 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 rounded-xl text-xs font-bold text-emerald-950 dark:text-emerald-200 transition cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <div className="text-left">
                  <span className="block">Firebase Cloud Database &amp; Quota-Safe Sync</span>
                  <span className="text-[10px] font-normal text-slate-600 dark:text-slate-400">
                    {firebaseEmail ? `Connected as ${firebaseEmail}` : 'Sign in with Google to upload & sync your registers'}
                  </span>
                </div>
              </div>
              <span className="text-[10px] bg-emerald-200/80 dark:bg-emerald-900/60 px-2 py-0.5 rounded text-emerald-900 dark:text-emerald-200 font-bold">
                Manage →
              </span>
            </button>
          )}
        </div>

        </div>

        {/* Footer Actions (Pinned) */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/70 dark:bg-slate-900/90">
          {confirmReset ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-rose-600 dark:text-rose-400">Reset all data?</span>
              <button
                type="button"
                onClick={() => {
                  onResetData();
                  setConfirmReset(false);
                  onClose();
                }}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition cursor-pointer"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold transition cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-rose-600 font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Baseline Data</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="bg-[#0c192c] hover:bg-[#132540] text-white px-5 py-2 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
