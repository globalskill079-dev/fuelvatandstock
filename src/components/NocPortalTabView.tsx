import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Company } from '../types';
import {
  fetchNocPortalData,
  NocPortalFullData,
  getNepalTodayAdIso,
  exportNocPortalSalesInvoicesToExcel,
  exportNocPartyLedgerToExcel,
} from '../utils/storageAndExport';
import { mapAdDateToBs, mapBsDateToAd, parseFiscalYearStartBsYear } from '../utils/nepalCalendar';
import { formatRs, formatLiters } from '../utils/vatAndStockCalculations';
import {
  RefreshCw,
  Download,
  Search,
  FileText,
  BookOpen,
  Building2,
  AlertCircle,
  Eye,
  EyeOff,
  Calendar,
  ExternalLink,
} from 'lucide-react';

interface NocPortalTabViewProps {
  company: Company;
  fiscalYear: string;
  dateRange?: { startAd: string; endAd: string };
  onDateRangeChange?: (next: { startAd: string; endAd: string }) => void;
}

export const NocPortalTabView: React.FC<NocPortalTabViewProps> = ({
  company,
  fiscalYear,
  dateRange,
  onDateRangeChange,
}) => {
  const todayAd = getNepalTodayAdIso();
  const fyStartYear = parseFiscalYearStartBsYear(fiscalYear) || 2083;
  const defaultStartAd =
    dateRange?.startAd ||
    (fyStartYear === 2083 ? '2026-07-17' : mapBsDateToAd(`${fyStartYear}.04.01`));
  const defaultEndAd =
    dateRange?.endAd ||
    (fyStartYear === 2083
      ? todayAd < '2027-07-16'
        ? todayAd
        : '2027-07-16'
      : mapBsDateToAd(`${fyStartYear + 1}.03.32`));

  const [portalSubTab, setPortalSubTab] = useState<'sales_invoice' | 'party_ledger'>('sales_invoice');
  const [startAd, setStartAd] = useState<string>(defaultStartAd);
  const [endAd, setEndAd] = useState<string>(defaultEndAd);
  const [searchTerm, setSearchTerm] = useState<string>('');

  const [username, setUsername] = useState<string>(company.portalUsername || company.code || '');
  const [password, setPassword] = useState<string>(company.portalPassword || '');
  const [showPassword, setShowPassword] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [portalData, setPortalData] = useState<NocPortalFullData | null>(null);

  useEffect(() => {
    setUsername(company.portalUsername || company.code || '');
    setPassword(company.portalPassword || '');
    setPortalData(null);
    setError(null);
  }, [company.id, company.portalUsername, company.portalPassword, company.code]);

  useEffect(() => {
    setStartAd(defaultStartAd);
    setEndAd(defaultEndAd);
  }, [defaultStartAd, defaultEndAd]);

  const loadPortalData = useCallback(
    async (
      overrideUser?: string,
      overridePass?: string,
      overrideStart?: string,
      overrideEnd?: string
    ) => {
      const u = (overrideUser ?? username).trim();
      const p = overridePass ?? password;
      if (!u || !p) {
        setError('Enter your NOC Customer Code and Portal Password to load live NOC Portal data.');
        return;
      }

      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchNocPortalData(company, fiscalYear, {
          portalUsername: u,
          portalPassword: p,
          startAd: overrideStart ?? startAd,
          endAd: overrideEnd ?? endAd,
        });
        setPortalData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to fetch data from NOC Portal.');
      } finally {
        setIsLoading(false);
      }
    },
    [company, fiscalYear, startAd, endAd, username, password]
  );

  // Auto-load once if saved credentials exist for the active company
  useEffect(() => {
    if (company.portalUsername && company.portalPassword) {
      loadPortalData(
        company.portalUsername,
        company.portalPassword,
        defaultStartAd,
        defaultEndAd
      );
    }
    // Intentionally trigger on station / FY change only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.id, fiscalYear]);

  const filteredInvoices = useMemo(() => {
    const rows = portalData?.salesInvoices || [];
    if (!searchTerm.trim()) return rows;
    const term = searchTerm.toLowerCase();
    return rows.filter(
      (r) =>
        r.branch.toLowerCase().includes(term) ||
        r.adDate.includes(term) ||
        r.bsDate.includes(term) ||
        r.item.toLowerCase().includes(term)
    );
  }, [portalData, searchTerm]);

  const filteredLedgerRows = useMemo(() => {
    const rows = portalData?.partyLedger?.rows || [];
    if (!searchTerm.trim()) return rows;
    const term = searchTerm.toLowerCase();
    return rows.filter(
      (r) =>
        r.description.toLowerCase().includes(term) ||
        r.item.toLowerCase().includes(term) ||
        r.adDate.includes(term) ||
        r.bsDate.includes(term)
    );
  }, [portalData, searchTerm]);

  const invoiceTotals = useMemo(() => {
    let petrolL = 0;
    let dieselL = 0;
    let totalQty = 0;
    let taxable = 0;
    let vat = 0;
    let net = 0;
    let splitAdjustedCount = 0;

    for (const r of filteredInvoices) {
      const upper = r.item.toUpperCase();
      if (upper.includes('PETROL') || /\bMS\b/.test(upper)) petrolL += r.quantity;
      else if (upper.includes('DIESEL') || /\bHSD\b/.test(upper)) dieselL += r.quantity;
      totalQty += r.quantity;
      taxable += r.taxableAmount;
      vat += r.vatAmount;
      net += r.netAmount;
      if (r.isSplitTankerAdjusted) splitAdjustedCount++;
    }

    return { petrolL, dieselL, totalQty, taxable, vat, net, splitAdjustedCount };
  }, [filteredInvoices]);

  const ledger = portalData?.partyLedger;

  const formatBalanceLabel = (val: number) => {
    const abs = formatRs(Math.abs(val));
    if (val < -0.005) return `Rs. ${abs} Cr (Advance)`;
    if (val > 0.005) return `Rs. ${abs} Dr (Payable)`;
    return `Rs. ${abs}`;
  };

  return (
    <div className="space-y-4">
      {/* Control Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Sub-view Switcher: Sales Invoice Data | Party Ledger */}
          <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200/60 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setPortalSubTab('sales_invoice')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                portalSubTab === 'sales_invoice'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-amber-600" />
              <span>Sales Invoice Data</span>
              {portalData && (
                <span className="text-[10px] font-mono bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 px-1.5 py-0.2 rounded-full">
                  {portalData.salesInvoices.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setPortalSubTab('party_ledger')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                portalSubTab === 'party_ledger'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
              <span>Party Ledger</span>
              {ledger && (
                <span className="text-[10px] font-mono bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 px-1.5 py-0.2 rounded-full">
                  {ledger.rows.length}
                </span>
              )}
            </button>
          </div>

          {/* Date Range + Search + Actions */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={startAd}
                onChange={(e) => {
                  const next = e.target.value;
                  setStartAd(next);
                  if (onDateRangeChange && /^\d{4}-\d{2}-\d{2}$/.test(next)) {
                    onDateRangeChange({ startAd: next, endAd: next > endAd ? next : endAd });
                  }
                }}
                aria-label="From Date (AD)"
                className="bg-transparent font-mono font-semibold text-slate-900 dark:text-white focus:outline-none text-xs"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={endAd}
                onChange={(e) => {
                  const next = e.target.value;
                  setEndAd(next);
                  if (onDateRangeChange && /^\d{4}-\d{2}-\d{2}$/.test(next)) {
                    onDateRangeChange({ startAd: next < startAd ? next : startAd, endAd: next });
                  }
                }}
                aria-label="To Date (AD)"
                className="bg-transparent font-mono font-semibold text-slate-900 dark:text-white focus:outline-none text-xs"
              />
              <span className="hidden xl:inline text-[10px] text-slate-500 font-mono ml-1">
                ({mapAdDateToBs(startAd).bsDate} – {mapAdDateToBs(endAd).bsDate})
              </span>
            </div>

            <div className="relative min-w-[190px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={portalSubTab === 'sales_invoice' ? 'Filter invoices...' : 'Filter ledger...'}
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
              />
            </div>

            <button
              type="button"
              onClick={() => loadPortalData()}
              disabled={isLoading}
              className="flex items-center gap-1.5 bg-[#0c192c] hover:bg-[#132540] text-white px-3.5 py-1.5 rounded-xl text-xs font-bold transition shadow-xs disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>{isLoading ? 'Fetching...' : 'Fetch NOC Portal'}</span>
            </button>

            {portalData && (
              <button
                type="button"
                onClick={() =>
                  portalSubTab === 'sales_invoice'
                    ? exportNocPortalSalesInvoicesToExcel(filteredInvoices, company, fiscalYear)
                    : ledger && exportNocPartyLedgerToExcel(ledger, company, fiscalYear)
                }
                className="flex items-center gap-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span>Export Excel</span>
              </button>
            )}

            <a
              href="https://eservice.nepaloil.org.np"
              target="_blank"
              rel="noreferrer"
              title="Open NOC eService Portal"
              className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-indigo-600 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Inline Credentials Row (Shown when credentials missing or error occurs) */}
        {(!company.portalUsername || !company.portalPassword || error) && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-end gap-3 text-xs">
            <div className="min-w-[180px]">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                NOC Customer Code
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="CDEA3001373"
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div className="min-w-[200px]">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                NOC Portal Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter portal password"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl pl-3 pr-8 py-1.5 font-mono text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => loadPortalData()}
              disabled={isLoading}
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 rounded-xl font-bold transition shadow-xs cursor-pointer disabled:opacity-50"
            >
              Connect & Load
            </button>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Loading State */}
      {isLoading && !portalData && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center space-y-2">
          <RefreshCw className="w-6 h-6 text-indigo-600 animate-spin mx-auto" />
          <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
            Fetching Live NOC Sales Invoice & Party Ledger...
          </p>
          <p className="text-xs text-slate-500">
            Querying eservice.nepaloil.org.np ({startAd} → {endAd})
          </p>
        </div>
      )}

      {/* SUB-TAB 1: NOC SALES INVOICE DATA */}
      {portalData && portalSubTab === 'sales_invoice' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
          <div className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                NOC SALES INVOICE REPORT
              </span>
              <span className="text-[11px] text-slate-500">
                ({filteredInvoices.length} rows · MS: {formatLiters(invoiceTotals.petrolL)} L · HSD: {formatLiters(invoiceTotals.dieselL)} L)
              </span>
              {invoiceTotals.splitAdjustedCount > 0 && (
                <span
                  title="NOC SalesInvoiceReport shows combined tanker VAT & Net on split-compartment rows. AutoVAT allocates exact 13% line VAT matching NOC Party Ledger."
                  className="text-[10px] font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 px-2 py-0.5 rounded-md"
                >
                  {invoiceTotals.splitAdjustedCount} split-tanker row(s) line-allocated (13% VAT)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-5 font-mono text-[11px] sm:text-xs font-bold">
              <span className="text-slate-700 dark:text-slate-300">
                Qty: <strong className="text-slate-900 dark:text-white">{formatLiters(invoiceTotals.totalQty)} L</strong>
              </span>
              <span className="text-slate-700 dark:text-slate-300">
                Taxable: <strong className="text-slate-900 dark:text-white">Rs. {formatRs(invoiceTotals.taxable)}</strong>
              </span>
              <span className="text-slate-700 dark:text-slate-300">
                VAT 13%: <strong className="text-emerald-600 dark:text-emerald-400">Rs. {formatRs(invoiceTotals.vat)}</strong>
              </span>
              <span className="text-slate-700 dark:text-slate-300">
                Net: <strong className="text-indigo-700 dark:text-indigo-400">Rs. {formatRs(invoiceTotals.net)}</strong>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-3 w-14 text-center">S.N.</th>
                  <th className="py-2.5 px-3">Branch</th>
                  <th className="py-2.5 px-3">Date (AD / BS)</th>
                  <th className="py-2.5 px-3">Item</th>
                  <th className="py-2.5 px-3 text-right">Rate (Rs.)</th>
                  <th className="py-2.5 px-3 text-right">Quantity (Ltr)</th>
                  <th className="py-2.5 px-3 text-right">Taxable Amount</th>
                  <th className="py-2.5 px-3 text-right">VAT Amount (13%)</th>
                  <th className="py-2.5 px-3 text-right">Net Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-400">
                      No NOC Sales Invoice rows found in this range.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((row, idx) => {
                    const upper = row.item.toUpperCase();
                    const isPetrol = upper.includes('PETROL') || /\bMS\b/.test(upper);
                    const isDiesel = upper.includes('DIESEL') || /\bHSD\b/.test(upper);
                    return (
                      <tr
                        key={`${row.adDate}-${row.item}-${idx}`}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition"
                      >
                        <td className="py-2.5 px-3 text-center text-slate-500 font-medium">{idx + 1}</td>
                        <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 font-medium">
                          {row.branch}
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-white">{row.adDate}</div>
                          <div className="text-[10px] text-slate-500">{row.bsDate}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              isPetrol
                                ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                                : isDiesel
                                ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800'
                            }`}
                          >
                            {row.item}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                          {row.rate.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatLiters(row.quantity)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatRs(row.taxableAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatRs(row.vatAmount)}
                          </div>
                          {row.isSplitTankerAdjusted && (
                            <div className="text-[10px] text-amber-600 line-through">
                              {formatRs(row.rawVatAmount)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {formatRs(row.netAmount)}
                          </div>
                          {row.isSplitTankerAdjusted && (
                            <div className="text-[10px] text-amber-600 line-through">
                              {formatRs(row.rawNetAmount)}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: NOC PARTY LEDGER */}
      {portalData && portalSubTab === 'party_ledger' && ledger && (
        <div className="space-y-4">
          {/* Party Info & Account Summary Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-3.5">
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-1.5 text-xs">
              <div className="flex items-center gap-2 text-indigo-700 dark:text-indigo-400 font-bold">
                <Building2 className="w-4 h-4 shrink-0" />
                <span className="truncate">{ledger.customerName || company.name}</span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] pt-1">
                <div>
                  <span className="text-slate-500">Customer Code:</span>{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">{ledger.customerCode || company.code}</strong>
                </div>
                <div>
                  <span className="text-slate-500">PAN:</span>{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">{ledger.panNumber || company.pan}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Type:</span>{' '}
                  <strong className="text-slate-800 dark:text-slate-200">{ledger.customerType || '-'}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Live Balance:</span>{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">{formatBalanceLabel(ledger.currentBalance)}</strong>
                </div>
              </div>
            </div>

            <div className="bg-[#f4f7fc] dark:bg-slate-900 border border-[#e2e8f0] dark:border-slate-800 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">OPENING BALANCE</span>
              <div className="text-base font-black font-mono text-slate-900 dark:text-white mt-1">
                {formatBalanceLabel(ledger.openingBalance)}
              </div>
            </div>

            <div className="bg-[#fff7ed] dark:bg-slate-900 border border-[#fed7aa] dark:border-amber-900/60 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider">
                DEBIT ENTRIES (INVOICES)
              </span>
              <div className="text-base font-black font-mono text-amber-900 dark:text-amber-300 mt-1">
                Rs. {formatRs(ledger.debitEntries)}
              </div>
            </div>

            <div className="bg-[#f0fdf4] dark:bg-slate-900 border border-[#bbf7d0] dark:border-emerald-900/60 rounded-2xl p-4 shadow-xs">
              <span className="text-[10px] font-bold text-emerald-800 dark:text-emerald-300 uppercase tracking-wider">
                CREDIT ENTRIES / CLOSING
              </span>
              <div className="text-base font-black font-mono text-emerald-700 dark:text-emerald-400 mt-1">
                Rs. {formatRs(ledger.creditEntries)}
              </div>
              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">
                Closing: {formatBalanceLabel(ledger.closingBalance)}
              </div>
            </div>
          </div>

          {/* Party Ledger Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
            <div className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 px-4 py-2.5 flex items-center justify-between text-xs font-bold">
              <span className="text-slate-900 dark:text-white uppercase tracking-wider">
                NOC PARTY LEDGER STATEMENT ({filteredLedgerRows.length} entries)
              </span>
              <span className="font-mono text-slate-600 dark:text-slate-300 text-[11px]">
                {startAd} → {endAd}
              </span>
            </div>

            <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3 w-14 text-center">S.N.</th>
                    <th className="py-2.5 px-3">Date (AD / BS)</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3">Item / Particulars</th>
                    <th className="py-2.5 px-3 text-right">Taxable Amt</th>
                    <th className="py-2.5 px-3 text-right">Tax Amt</th>
                    <th className="py-2.5 px-3 text-right">Debit (Rs.)</th>
                    <th className="py-2.5 px-3 text-right">Credit (Rs.)</th>
                    <th className="py-2.5 px-3 text-right">Balance (Rs.)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredLedgerRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">
                        No Party Ledger entries found for the selected filter.
                      </td>
                    </tr>
                  ) : (
                    filteredLedgerRows.map((row, idx) => {
                      const isPayment = /payment/i.test(row.description);
                      const isInvoice = /invoice/i.test(row.description);
                      return (
                        <tr
                          key={`${row.adDate}-${row.description}-${idx}`}
                          className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition ${
                            isPayment ? 'bg-emerald-50/20 dark:bg-emerald-950/10' : ''
                          }`}
                        >
                          <td className="py-2.5 px-3 text-center text-slate-500 font-medium">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                            <div className="font-bold text-slate-900 dark:text-white">{row.adDate}</div>
                            <div className="text-[10px] text-slate-500">{row.bsDate}</div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                isInvoice
                                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                  : isPayment
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {row.description}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200 font-medium">
                            {row.item || '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                            {row.taxableAmount ? formatRs(row.taxableAmount) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                            {row.taxAmount ? formatRs(row.taxAmount) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-800 dark:text-amber-400 tabular-nums">
                            {row.debit > 0 ? formatRs(row.debit) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                            {row.credit > 0 ? formatRs(row.credit) : '-'}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums ${
                              row.balance < 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {formatRs(row.balance)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
