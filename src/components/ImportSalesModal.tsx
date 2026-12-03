import React, { useState, useEffect } from 'react';
import { Company, SalesRecord } from '../types';
import {
  parseSalesExcelFile,
  parseCopiedSalesTableText,
  validateSalesRecordsFiscalYear,
  compareBillNumbersChronologically,
  sortSalesRecordsWithReturnChronology,
  detectMissingReturnSequences,
  SalesParseDiagnostics,
  AUTHENTIC_PUMP_SALES_RECORDS,
} from '../utils/storageAndExport';
import { doesRecordMatchFiscalYear } from '../utils/nepalCalendar';
import { formatRs, formatLiters } from '../utils/vatAndStockCalculations';
import { X, Upload, FileSpreadsheet, CheckCircle2, AlertCircle, ExternalLink, Copy, Check, ClipboardPaste, Server, Puzzle, Lock, RefreshCw, ArrowLeftRight } from 'lucide-react';

export type SalesImportMode = 'merge' | 'replace' | 'append';

export interface PendingSpasReview {
  fileName: string;
  sourceUrl?: string;
  matchedCompanyId: string;
  records: SalesRecord[];
  diagnostics?: SalesParseDiagnostics;
  error?: string;
  warning?: string;
}

interface ImportSalesModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeCompany: Company;
  fiscalYear: string;
  existingRecords: SalesRecord[];
  onImportSuccess: (records: SalesRecord[], mode: SalesImportMode) => void;
  pendingSpasReview?: PendingSpasReview | null;
  onClearPendingReview?: () => void;
  onSyncSpasItemwise?: () => void;
  isSyncingSpas?: boolean;
}

export const ImportSalesModal: React.FC<ImportSalesModalProps> = ({
  isOpen,
  onClose,
  activeCompany,
  fiscalYear,
  existingRecords,
  onImportSuccess,
  pendingSpasReview,
  onClearPendingReview,
  onSyncSpasItemwise,
  isSyncingSpas,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [pastedText, setPastedText] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [parsedRecords, setParsedRecords] = useState<SalesRecord[] | null>(null);
  const [parseDiagnostics, setParseDiagnostics] = useState<SalesParseDiagnostics | null>(null);
  const [importMode, setImportMode] = useState<SalesImportMode>('merge');
  const [error, setError] = useState<string | null>(null);
  const [fyWarning, setFyWarning] = useState<string | null>(null);
  const [showAllPreview, setShowAllPreview] = useState(false);

  useEffect(() => {
    if (isOpen && !pendingSpasReview) {
      setImportMode('merge');
    }
  }, [isOpen, pendingSpasReview]);

  useEffect(() => {
    if (pendingSpasReview) {
      setError(pendingSpasReview.error || null);
      setFyWarning(pendingSpasReview.warning || null);
      setParsedRecords(pendingSpasReview.records.length > 0 ? pendingSpasReview.records : null);
      setParseDiagnostics(pendingSpasReview.diagnostics || null);
      setShowAllPreview(false);
      setImportMode('merge');
    }
  }, [pendingSpasReview]);

  if (!isOpen) return null;

  const copyCredential = (key: string, val?: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleParsePasted = (textToParse: string) => {
    setError(null);
    setFyWarning(null);
    setParseDiagnostics(null);
    const result = parseCopiedSalesTableText(textToParse, activeCompany.id, fiscalYear);
    if (result.records.length === 0) {
      setError('Could not find valid Sales VAT Register rows in the pasted text. Select the table rows in SPAS (Ctrl+C) and paste here.');
      setParsedRecords(null);
      return;
    }

    const fyValidation = validateSalesRecordsFiscalYear(result.records, fiscalYear);
    if (fyValidation.validRecords.length === 0) {
      setError(fyValidation.errorMessage || `Fiscal Year mismatch with ${fiscalYear}.`);
      setParsedRecords(null);
      return;
    }

    if (fyValidation.mismatchedRecords.length > 0 && fyValidation.errorMessage) {
      setFyWarning(fyValidation.errorMessage);
    }
    setParseDiagnostics(result.diagnostics);
    setParsedRecords(fyValidation.validRecords);
  };

  const handleReadClipboard = async () => {
    try {
      const clipText = await navigator.clipboard.readText();
      setPastedText(clipText);
      handleParsePasted(clipText);
    } catch {
      setError('Clipboard access was blocked by the browser. Click inside the text box below and press Ctrl+V.');
    }
  };

  const getVoucherSignature = (r: SalesRecord) =>
    `${(r.billNo || '').trim().toLowerCase()}|${(r.nepaliDate || r.date || '').trim().replace(/[-/]/g, '.')}|${(r.product || '').trim().toLowerCase()}|${r.isCreditNote ? 'cn' : 'si'}|${Math.round(Math.abs(r.taxableAmount) * 100)}`;

  const getBillTypeKey = (r: SalesRecord) =>
    `${(r.billNo || '').trim().toLowerCase()}|${r.isCreditNote ? 'cn' : 'si'}`;

  const existingSignatures = new Set(existingRecords.map(getVoucherSignature));
  const existingBillTypes = new Set(
    existingRecords.filter((r) => Boolean((r.billNo || '').trim())).map(getBillTypeKey)
  );
  const duplicateCount = parsedRecords
    ? parsedRecords.filter(
        (r) =>
          existingSignatures.has(getVoucherSignature(r)) ||
          Boolean((r.billNo || '').trim() && existingBillTypes.has(getBillTypeKey(r)))
      ).length
    : 0;
  const newCount = parsedRecords ? parsedRecords.length - duplicateCount : 0;

  const invoicePreviewRecords = parsedRecords
    ? parsedRecords
        .filter((r) => !r.isCreditNote && r.taxableAmount >= 0)
        .sort((a, b) => compareBillNumbersChronologically(a.billNo, b.billNo))
    : [];

  const returnPreviewRecords = parsedRecords
    ? parsedRecords
        .filter((r) => r.isCreditNote || r.taxableAmount < 0)
        .sort((a, b) => compareBillNumbersChronologically(a.billNo, b.billNo))
    : [];

  const existingReturnRecords =
    existingRecords.length > 0 && importMode === 'merge'
      ? existingRecords.filter((r) => r.isCreditNote || r.taxableAmount < 0)
      : [];
  const missingReturnBills = parsedRecords
    ? detectMissingReturnSequences(
        existingReturnRecords.length > 0
          ? [...existingReturnRecords, ...returnPreviewRecords]
          : returnPreviewRecords
      )
    : [];
  const missingReturnBillSet = new Set(missingReturnBills.map((b) => b.toUpperCase()));
  const recoverableFromExisting =
    missingReturnBills.length > 0
      ? existingRecords.filter(
          (r) =>
            (r.isCreditNote || r.taxableAmount < 0) &&
            missingReturnBillSet.has((r.billNo || '').trim().toUpperCase())
        )
      : [];
  const existingRecoverBills = new Set(recoverableFromExisting.map((r) => (r.billNo || '').trim().toUpperCase()));
  const recoverableFromBaseline =
    missingReturnBills.length > 0
      ? AUTHENTIC_PUMP_SALES_RECORDS.filter(
          (r) =>
            r.stationId === activeCompany.id &&
            doesRecordMatchFiscalYear(r, fiscalYear) &&
            (r.isCreditNote || r.taxableAmount < 0) &&
            missingReturnBillSet.has((r.billNo || '').trim().toUpperCase()) &&
            !existingRecoverBills.has((r.billNo || '').trim().toUpperCase())
        )
      : [];
  const recoverableExistingReturns = [...recoverableFromExisting, ...recoverableFromBaseline];

  const handleRestoreMissingReturns = () => {
    if (!parsedRecords || recoverableExistingReturns.length === 0) return;
    const restored = recoverableExistingReturns.map((r) => ({ ...r }));
    setParsedRecords(sortSalesRecordsWithReturnChronology([...parsedRecords, ...restored]));
  };

  const handleFileChange = async (selectedFile: File) => {
    setFile(selectedFile);
    setError(null);
    setFyWarning(null);
    setParseDiagnostics(null);
    setIsProcessing(true);

    try {
      const result = await parseSalesExcelFile(selectedFile, activeCompany.id, fiscalYear);
      if (result.records.length === 0) {
        setError('No valid sales invoice records found in this file. Please check column headers.');
        setParsedRecords(null);
        return;
      }

      const fyValidation = validateSalesRecordsFiscalYear(result.records, fiscalYear);
      if (fyValidation.validRecords.length === 0) {
        setError(fyValidation.errorMessage || `Fiscal Year mismatch with ${fiscalYear}.`);
        setParsedRecords(null);
        return;
      }

      if (fyValidation.mismatchedRecords.length > 0 && fyValidation.errorMessage) {
        setFyWarning(fyValidation.errorMessage);
      }
      setParseDiagnostics(result.diagnostics);
      setParsedRecords(fyValidation.validRecords);
    } catch (err: any) {
      setError(err.message || 'Error processing spreadsheet file.');
      setParsedRecords(null);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileChange(e.dataTransfer.files[0]);
    }
  };

  const handleConfirm = () => {
    if (parsedRecords && parsedRecords.length > 0) {
      const targetCompanyId = pendingSpasReview?.matchedCompanyId || activeCompany.id;
      const validOnly = parsedRecords.filter((r) => doesRecordMatchFiscalYear(r, fiscalYear));
      if (validOnly.length === 0) {
        setError(`Fiscal Year mismatch: None of these records belong to ${fiscalYear}.`);
        setParsedRecords(null);
        return;
      }
      const normalizedForStation = sortSalesRecordsWithReturnChronology(
        validOnly.map((r) => ({
          ...r,
          stationId: targetCompanyId || r.stationId,
        }))
      );
      onImportSuccess(normalizedForStation, existingRecords.length > 0 ? importMode : 'append');
      setParsedRecords(null);
      setFile(null);
      setError(null);
      setFyWarning(null);
      onClearPendingReview?.();
      onClose();
    }
  };

  const handleDiscardAndClose = () => {
    setParsedRecords(null);
    setFile(null);
    setError(null);
    setFyWarning(null);
    onClearPendingReview?.();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-black/75 backdrop-blur-xs">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-600 dark:text-amber-400" />
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {pendingSpasReview ? 'Review Captured SPAS Sales Register' : 'Import Invoicing Sales Data'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">{activeCompany.name} · {fiscalYear}</p>
            </div>
          </div>
          <button
            onClick={handleDiscardAndClose}
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* Active Pump SPAS Software Portal Quick-Open Bar (hidden during review focus) */}
          {!pendingSpasReview && activeCompany.softwareHostUrl && (
            <div className="p-3 bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 rounded-xl space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sky-950 dark:text-sky-200 font-bold">
                  <Server className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>Connected Software Portal ({activeCompany.softwareType || 'SPAS ERP'})</span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {onSyncSpasItemwise && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSyncSpasItemwise();
                      }}
                      disabled={isSyncingSpas}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-70 text-white text-[11px] font-bold transition shadow-xs cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncingSpas ? 'animate-spin' : ''}`} />
                      <span>{isSyncingSpas ? 'Syncing SPAS...' : 'Auto-Download Itemwise'}</span>
                    </button>
                  )}
                  <a
                    href={activeCompany.softwareHostUrl.startsWith('http') ? activeCompany.softwareHostUrl : `http://${activeCompany.softwareHostUrl}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold transition shadow-xs"
                  >
                    <span>Open Sales VAT Register</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => copyCredential('user', activeCompany.softwareUsername)}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 text-slate-700 dark:text-slate-300 font-mono hover:border-sky-400 cursor-pointer"
                >
                  <span>User: <strong>{activeCompany.softwareUsername || 'admin'}</strong></span>
                  {copiedKey === 'user' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-400" />}
                </button>
                <button
                  type="button"
                  onClick={() => copyCredential('pass', activeCompany.softwarePassword)}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 text-slate-700 dark:text-slate-300 font-mono hover:border-sky-400 cursor-pointer"
                >
                  <span>Pass: <strong>{activeCompany.softwarePassword ? '••••••' : 'N/A'}</strong></span>
                  {copiedKey === 'pass' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-400" />}
                </button>
                <span className="text-slate-500 dark:text-slate-400 truncate max-w-xs font-mono text-[10px]">
                  {activeCompany.softwareHostUrl}
                </span>
              </div>
            </div>
          )}


          {/* Captured SPAS Review Header Banner (Company Locked Automatically) */}
          {pendingSpasReview && (
            <div className="p-3.5 bg-indigo-50/90 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-800/70 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-bold text-indigo-950 dark:text-indigo-200 flex items-center gap-1.5">
                  <Puzzle className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>Captured from SPAS: <span className="font-mono">{pendingSpasReview.fileName}</span></span>
                </div>
                <p className="text-[11px] text-indigo-800/80 dark:text-indigo-300/80 mt-0.5">
                  Company and Fiscal Year ({fiscalYear}) verified automatically. Review the rows below and click Confirm to load.
                </p>
              </div>
              {activeCompany.id && (
                <div className="shrink-0 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700/80 rounded-lg px-3 py-2 flex items-center gap-2 shadow-2xs">
                  <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 leading-none">
                      Verified Company
                    </div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">
                      {activeCompany.name} {activeCompany.pan ? `(${activeCompany.pan})` : ''}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {!parsedRecords ? (
            <div className="space-y-3">
              {/* Source Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setInputMode('file');
                    setError(null);
                  }}
                  className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    inputMode === 'file'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload .xls / .xlsx / .csv</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInputMode('paste');
                    setError(null);
                  }}
                  className={`py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    inputMode === 'paste'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Paste Copied Portal Table</span>
                </button>
              </div>

              {inputMode === 'file' ? (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDrop}
                  className="border-2 border-dashed border-slate-300 dark:border-slate-800 hover:border-blue-500 dark:hover:border-amber-500/60 rounded-xl p-8 text-center transition flex flex-col items-center justify-center gap-3 bg-slate-50 dark:bg-slate-950/40"
                >
                  <Upload className="w-10 h-10 text-blue-600/80 dark:text-amber-400/80" />
                  <div>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      Drag and drop your sales billing file here
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Supports IRD DetailSalesVatRegister (.xls), Excel (.xlsx), and CSV files
                    </p>
                  </div>

                  <label className="cursor-pointer px-4 py-2 bg-blue-600 hover:bg-blue-700 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold rounded-lg text-white dark:text-slate-200 transition shadow-xs">
                    <span>Browse Local Computer</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(e) => e.target.files && e.target.files[0] && handleFileChange(e.target.files[0])}
                    />
                  </label>

                  {isProcessing && (
                    <p className="text-xs text-blue-600 dark:text-amber-400 animate-pulse mt-2 font-medium">
                      Parsing invoices and computing 13% Nepal VAT breakdowns...
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-3 border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50 dark:bg-slate-950/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Open the SPAS portal link above, copy the Sales VAT Register table (Ctrl+C), and paste below:
                    </span>
                    <button
                      type="button"
                      onClick={handleReadClipboard}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition cursor-pointer"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      <span>Paste from Clipboard</span>
                    </button>
                  </div>
                  <textarea
                    rows={6}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder="Paste copied rows from SPAS Sales VAT Register here (Ctrl+V)..."
                    className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!pastedText.trim()}
                      onClick={() => handleParsePasted(pastedText)}
                      className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-bold transition cursor-pointer"
                    >
                      Parse Copied Rows
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Ready to load: {parsedRecords.length} sales line item(s)
                  {existingRecords.length > 0 && ` (${newCount} new, ${duplicateCount} already in register)`}
                </span>
                <button
                  onClick={() => {
                    setParsedRecords(null);
                    setFyWarning(null);
                    onClearPendingReview?.();
                  }}
                  className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Choose different file
                </button>
              </div>

              {fyWarning && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs rounded-lg flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{fyWarning}</span>
                </div>
              )}

              {/* Summary Stats */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 block font-medium">Sales Invoices</span>
                  <strong className="text-blue-700 dark:text-amber-400 font-mono text-sm">
                    {invoicePreviewRecords.length} ({formatLiters(invoicePreviewRecords.reduce((s, r) => s + r.quantityL, 0))} L)
                  </strong>
                  <span className="text-[11px] text-slate-500 font-mono block mt-0.5">
                    Rs. {formatRs(invoicePreviewRecords.reduce((s, r) => s + r.grossSales, 0))}
                  </span>
                </div>
                <div className="bg-rose-50/70 dark:bg-rose-950/30 p-3 rounded-lg border border-rose-200 dark:border-rose-800/70">
                  <span className="text-rose-700 dark:text-rose-300 block font-medium">Sales Returns (CN)</span>
                  <strong className="text-rose-700 dark:text-rose-400 font-mono text-sm">
                    {returnPreviewRecords.length} ({formatLiters(returnPreviewRecords.reduce((s, r) => s + r.quantityL, 0))} L)
                  </strong>
                  <span className="text-[11px] text-rose-600/80 dark:text-rose-400/80 font-mono block mt-0.5">
                    -Rs. {formatRs(Math.abs(returnPreviewRecords.reduce((s, r) => s + r.grossSales, 0)))}
                  </span>
                </div>
                <div className="bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 block font-medium">Net Gross Sales</span>
                  <strong className="text-slate-900 dark:text-slate-100 font-mono text-sm">
                    Rs. {formatRs(parsedRecords.reduce((s, r) => s + r.grossSales, 0))}
                  </strong>
                </div>
                <div className="bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 block font-medium">Net VAT (13%)</span>
                  <strong className="text-slate-900 dark:text-slate-100 font-mono text-sm">
                    Rs. {formatRs(parsedRecords.reduce((s, r) => s + r.vatAmount, 0))}
                  </strong>
                </div>
              </div>

              {/* Dedicated Sales Returns Confirmation Table (Strict Bill Number Chronology) */}
              {returnPreviewRecords.length > 0 ? (
                <div className="border border-rose-200 dark:border-rose-800/70 rounded-xl overflow-hidden bg-rose-50/40 dark:bg-rose-950/20">
                  <div className="px-3.5 py-2.5 bg-rose-100/70 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-800/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-bold text-rose-900 dark:text-rose-200">
                      <ArrowLeftRight className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <span>Sales Return Data to Confirm ({returnPreviewRecords.length} Credit Notes · Strict Bill Chronology)</span>
                    </div>
                    <span className="font-mono font-bold text-rose-700 dark:text-rose-300">
                      Total Return: Rs. {formatRs(Math.abs(returnPreviewRecords.reduce((s, r) => s + r.grossSales, 0)))}
                    </span>
                  </div>
                  <div className="overflow-auto max-h-52 bg-white dark:bg-slate-950">
                    <table className="w-full text-xs text-left whitespace-nowrap">
                      <thead className="sticky top-0 bg-rose-50 dark:bg-slate-900 border-b border-rose-200 dark:border-slate-800 text-rose-900 dark:text-rose-300 font-semibold">
                        <tr>
                          <th className="px-3 py-2">#</th>
                          <th className="px-3 py-2">Date (BS)</th>
                          <th className="px-3 py-2">Return Bill No</th>
                          <th className="px-3 py-2">Ref Invoice</th>
                          <th className="px-3 py-2">Customer</th>
                          <th className="px-3 py-2">Product</th>
                          <th className="px-3 py-2 text-right">Qty</th>
                          <th className="px-3 py-2 text-right">Taxable (Rs)</th>
                          <th className="px-3 py-2 text-right">Gross (Rs)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rose-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                        {returnPreviewRecords.map((r, idx) => (
                          <tr key={r.id}>
                            <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                            <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">{r.nepaliDate}</td>
                            <td className="px-3 py-2 font-mono text-rose-700 dark:text-rose-400 font-bold">{r.billNo}</td>
                            <td className="px-3 py-2 font-mono text-slate-500 dark:text-slate-400">{r.originalInvoiceRef || '-'}</td>
                            <td className="px-3 py-2 truncate max-w-[160px]">{r.customer}</td>
                            <td className="px-3 py-2 font-semibold">{r.product}</td>
                            <td className="px-3 py-2 text-right font-mono">{formatLiters(r.quantityL)}</td>
                            <td className="px-3 py-2 text-right font-mono text-rose-600 dark:text-rose-400">
                              -Rs. {formatRs(Math.abs(r.taxableAmount))}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-rose-700 dark:text-rose-400">
                              -Rs. {formatRs(Math.abs(r.grossSales))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {missingReturnBills.length > 0 && (
                    <div className="px-3.5 py-2.5 bg-amber-50 dark:bg-amber-950/60 border-t border-amber-200 dark:border-amber-800/70 text-[11px] text-amber-900 dark:text-amber-200 space-y-1.5">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="space-y-1 flex-1">
                          <div className="font-bold">
                            Missing Return Sequence Detected: {missingReturnBills.join(', ')}
                          </div>
                          {parseDiagnostics?.skippedReturnRows && parseDiagnostics.skippedReturnRows.length > 0 ? (
                            <p className="text-amber-800 dark:text-amber-300">
                              Found in spreadsheet but skipped: {parseDiagnostics.skippedReturnRows.map((s) => `${s.billNo} (${s.reason})`).join('; ')}
                            </p>
                          ) : (
                            <p className="text-amber-800 dark:text-amber-300">
                              Not present anywhere in this SPAS <span className="font-mono">Itemwise Register</span> export file. SPAS omits non-inventory / amount-adjustment credit notes (e.g. amount mistakes) from Itemwise Register, while keeping them in SPAS&apos;s <span className="font-semibold">Excel (SalesVatRegister)</span> export.
                            </p>
                          )}
                          {recoverableExistingReturns.length > 0 && (
                            <div className="pt-1 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={handleRestoreMissingReturns}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] transition cursor-pointer shadow-2xs"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>
                                  Include {recoverableExistingReturns.map((r) => `${r.billNo} (-Rs. ${formatRs(Math.abs(r.grossSales))})`).join(', ')} from existing register
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>0 Sales Return (Credit Note) rows detected in this import.</span>
                </div>
              )}

              {/* Sales Invoices Preview Table */}
              {invoicePreviewRecords.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-50 dark:bg-slate-950">
                  <div className="px-3.5 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                    <span>Sales Invoices to Confirm ({invoicePreviewRecords.length} Rows)</span>
                  </div>
                  <div className="overflow-auto max-h-56">
                    <table className="w-full text-xs text-left whitespace-nowrap">
                      <thead className="sticky top-0 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 font-semibold">
                        <tr>
                          <th className="px-3 py-2">Date (BS)</th>
                          <th className="px-3 py-2">Bill No</th>
                          <th className="px-3 py-2">Customer</th>
                          <th className="px-3 py-2">Product</th>
                          <th className="px-3 py-2 text-right">Liters</th>
                          <th className="px-3 py-2 text-right">Taxable (Rs)</th>
                          <th className="px-3 py-2 text-right">Gross (Rs)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                        {(showAllPreview ? invoicePreviewRecords : invoicePreviewRecords.slice(0, 25)).map((r) => (
                          <tr key={r.id}>
                            <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">{r.nepaliDate}</td>
                            <td className="px-3 py-2 font-mono text-blue-700 dark:text-amber-400 font-bold">{r.billNo}</td>
                            <td className="px-3 py-2 truncate max-w-[160px]">{r.customer}</td>
                            <td className="px-3 py-2 font-semibold">{r.product}</td>
                            <td className="px-3 py-2 text-right font-mono">{formatLiters(r.quantityL)}</td>
                            <td className="px-3 py-2 text-right font-mono">Rs. {formatRs(r.taxableAmount)}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold">Rs. {formatRs(r.grossSales)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {invoicePreviewRecords.length > 25 && (
                <div className="flex items-center justify-center gap-2 text-[11px] text-slate-500">
                  <span>
                    Showing {showAllPreview ? invoicePreviewRecords.length : 25} of {invoicePreviewRecords.length} sales invoice rows.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllPreview(!showAllPreview)}
                    className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline cursor-pointer"
                  >
                    {showAllPreview ? 'Show fewer' : `Show all ${invoicePreviewRecords.length} rows`}
                  </button>
                </div>
              )}

              {/* Existing Vouchers Conflict Handling */}
              {existingRecords.length > 0 && (
                <div className="p-3.5 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-xl space-y-2.5 text-xs">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-amber-900 dark:text-amber-200">
                        {existingRecords.length} voucher(s) already exist in {activeCompany.name}&apos;s Sales Register
                      </div>
                      <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 mt-0.5">
                        {duplicateCount > 0
                          ? `Detected ${duplicateCount} matching voucher(s) already in register and ${newCount} new voucher(s). Choose how to import:`
                          : `All ${parsedRecords.length} voucher(s) in this file are new. Choose how to combine them:`}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-1.5 pl-6">
                    <label className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition ${
                      importMode === 'merge'
                        ? 'bg-white dark:bg-slate-900 border-indigo-500 shadow-xs'
                        : 'border-amber-200/70 dark:border-slate-700 hover:bg-white/60 dark:hover:bg-slate-900/50'
                    }`}>
                      <input
                        type="radio"
                        name="salesImportMode"
                        checked={importMode === 'merge'}
                        onChange={() => setImportMode('merge')}
                        className="mt-0.5 text-indigo-600"
                      />
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white block">
                          Keep existing &amp; skip duplicates (Recommended)
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Adds {newCount} new voucher(s) and skips {duplicateCount} duplicate(s) to prevent double-counting.
                        </span>
                      </div>
                    </label>

                    <label className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition ${
                      importMode === 'replace'
                        ? 'bg-white dark:bg-slate-900 border-rose-500 shadow-xs'
                        : 'border-amber-200/70 dark:border-slate-700 hover:bg-white/60 dark:hover:bg-slate-900/50'
                    }`}>
                      <input
                        type="radio"
                        name="salesImportMode"
                        checked={importMode === 'replace'}
                        onChange={() => setImportMode('replace')}
                        className="mt-0.5 text-rose-600"
                      />
                      <div>
                        <span className="font-bold text-rose-700 dark:text-rose-400 block">
                          Replace entire Sales Register
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Deletes all {existingRecords.length} existing voucher(s) and saves only these {parsedRecords.length} voucher(s).
                        </span>
                      </div>
                    </label>

                    <label className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition ${
                      importMode === 'append'
                        ? 'bg-white dark:bg-slate-900 border-amber-500 shadow-xs'
                        : 'border-amber-200/70 dark:border-slate-700 hover:bg-white/60 dark:hover:bg-slate-900/50'
                    }`}>
                      <input
                        type="radio"
                        name="salesImportMode"
                        checked={importMode === 'append'}
                        onChange={() => setImportMode('append')}
                        className="mt-0.5 text-amber-600"
                      />
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white block">
                          Append all rows (Allow duplicates)
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Adds all {parsedRecords.length} row(s) on top of the {existingRecords.length} existing voucher(s).
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              )}

            </div>
          )}

          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs rounded-lg flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {parsedRecords && (
          <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/95 shrink-0 flex items-center justify-between gap-3">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
              Target: <strong className="text-slate-800 dark:text-slate-200">{activeCompany.name}</strong>
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={handleDiscardAndClose}
                className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                {pendingSpasReview ? 'Discard' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="px-5 py-2 rounded-lg text-xs font-bold text-white dark:text-slate-950 bg-blue-600 dark:bg-amber-500 hover:bg-blue-700 dark:hover:bg-amber-400 transition shadow-xs cursor-pointer"
              >
                {existingRecords.length > 0 && importMode === 'replace'
                  ? `Confirm & Replace with ${parsedRecords.length} Voucher(s)`
                  : existingRecords.length > 0 && importMode === 'merge'
                  ? `Confirm & Load ${newCount} New Voucher(s)`
                  : `Confirm & Load ${parsedRecords.length} Voucher(s)`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
