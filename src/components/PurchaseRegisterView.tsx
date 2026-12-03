import React, { useState } from 'react';
import { Company, PurchaseRecord } from '../types';
import { formatRs, formatLiters } from '../utils/vatAndStockCalculations';
import {
  ShoppingCart,
  ArrowLeftRight,
  Fuel,
  Calendar,
  Upload,
  Download,
  Search,
  ChevronDown,
  ChevronRight,
  Layers,
  FileText,
  X,
  Trash2,
  AlertTriangle,
  RefreshCw,
  Globe,
  Clock,
} from 'lucide-react';
import { exportPurchaseRegisterToExcel, compareBillNumbersChronologically } from '../utils/storageAndExport';
import { formatRegisterDualDates, getFiscalYearAdBounds, mapAdDateToBs } from '../utils/nepalCalendar';
import {
  groupRowsByInvoice,
  groupRowsByMonth,
  groupRowsByParty,
  GroupedSummaryRow,
} from '../utils/registerGrouping';
import { NepalCalendarModal } from './NepalCalendarModal';
import { ExcelColumnHeader } from './ExcelColumnHeader';
import { NocPortalTabView } from './NocPortalTabView';

interface PurchaseRegisterViewProps {
  company: Company;
  records: PurchaseRecord[];
  fiscalYear: string;
  dateRange: { startAd: string; endAd: string };
  onDateRangeChange: (next: { startAd: string; endAd: string }) => void;
  onResetDateRange?: () => void;
  onOpenNocSync: () => void;
  onOpenManualEntry: () => void;
  onOpenImportModal: () => void;
  lastSyncedAt?: number;
  onDeleteRecord: (id: string) => void;
  onClearAll: () => void;
}

export const PurchaseRegisterView: React.FC<PurchaseRegisterViewProps> = ({
  company,
  records,
  fiscalYear,
  dateRange,
  onDateRangeChange,
  onResetDateRange,
  onOpenNocSync,
  onOpenManualEntry,
  onOpenImportModal,
  lastSyncedAt = 0,
  onClearAll,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeSubTab, setActiveSubTab] = useState<'all' | 'fuel' | 'other' | 'noc_portal'>('all');
  const [showReturnsInTable, setShowReturnsInTable] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'invoices' | 'month' | 'supplier'>('invoices');
  const [isGrouped, setIsGrouped] = useState<boolean>(true);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [isCalendarModalOpen, setIsCalendarModalOpen] = useState<boolean>(false);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState<boolean>(false);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Excel-style interactive sorting and column filtering state (default: latest date first)
  const [sortKey, setSortKey] = useState<string | null>('nepaliDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc' | null>('desc');
  const [columnFilters, setColumnFilters] = useState<Record<string, Set<string> | null>>({});

  const getProductOrderRank = (product?: string): number => {
    const p = (product || '').trim().toUpperCase();
    if (p === 'PETROL' || p === 'MS') return 0;
    if (p === 'DIESEL' || p === 'HSD') return 1;
    return 2;
  };

  const handleSort = (key: string, explicitDir?: 'asc' | 'desc') => {
    if (explicitDir) {
      setSortKey(key);
      setSortDir(explicitDir);
      return;
    }
    if (sortKey === key) {
      if (sortDir === 'asc') setSortDir('desc');
      else if (sortDir === 'desc') {
        setSortKey(null);
        setSortDir(null);
      } else {
        setSortDir('asc');
      }
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const handleFilterChange = (key: string, values: Set<string> | null) => {
    setColumnFilters((prev) => ({
      ...prev,
      [key]: values,
    }));
  };

  const hasActiveFilters = Object.values(columnFilters).some((f) => f !== null && f.size > 0) || searchTerm.trim().length > 0;

  const handleClearAllFilters = () => {
    setColumnFilters({});
    setSearchTerm('');
    setSortKey('nepaliDate');
    setSortDir('desc');
  };

  const fyBounds = getFiscalYearAdBounds(fiscalYear);
  const effectiveStartAd = dateRange.startAd || fyBounds.startAd;
  const effectiveEndAd =
    (dateRange.endAd || fyBounds.endAd) >= effectiveStartAd
      ? dateRange.endAd || fyBounds.endAd
      : effectiveStartAd;
  const bsStartInfo = mapAdDateToBs(effectiveStartAd);
  const bsEndInfo = mapAdDateToBs(effectiveEndAd);
  const isFullFyRange =
    effectiveStartAd === fyBounds.startAd &&
    (effectiveEndAd === fyBounds.endAd || effectiveEndAd === fyBounds.adEndFull);
  const rangeBadgeLabel = isFullFyRange
    ? `Full ${fiscalYear.replace(/\s*\(.*\)/, '')}`
    : bsStartInfo.bsMonthFormatted === bsEndInfo.bsMonthFormatted
    ? bsStartInfo.monthName
    : 'Custom Range';

  const handleStartDateInput = (nextStart: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextStart)) return;
    onDateRangeChange({
      startAd: nextStart,
      endAd: nextStart > effectiveEndAd ? nextStart : effectiveEndAd,
    });
  };

  const handleEndDateInput = (nextEnd: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextEnd)) return;
    onDateRangeChange({
      startAd: nextEnd < effectiveStartAd ? nextEnd : effectiveStartAd,
      endAd: nextEnd,
    });
  };

  // Scope records to selected AD date range
  const dateScopedRecords = React.useMemo(() => {
    return records.filter((rec) => {
      const dual = formatRegisterDualDates(rec.nepaliDate, rec.date);
      if (!dual.ad) return true;
      if (effectiveStartAd && dual.ad < effectiveStartAd) return false;
      if (effectiveEndAd && dual.ad > effectiveEndAd) return false;
      return true;
    });
  }, [records, effectiveStartAd, effectiveEndAd]);

  // Distinct filter values derived from the date-scoped dataset
  const uniqueSuppliers = React.useMemo(() => {
    const counts: Record<string, number> = {};
    dateScopedRecords.forEach((r) => {
      const s = r.supplier || 'Nepal Oil Corporation';
      counts[s] = (counts[s] || 0) + 1;
    });
    return Object.entries(counts).map(([val, count]) => ({
      value: val,
      label: val,
      count,
    }));
  }, [dateScopedRecords]);

  const uniquePans = React.useMemo(() => {
    const counts: Record<string, number> = {};
    dateScopedRecords.forEach((r) => {
      const p = r.pan || 'No PAN';
      counts[p] = (counts[p] || 0) + 1;
    });
    return Object.entries(counts).map(([val, count]) => ({
      value: val,
      label: val,
      count,
    }));
  }, [dateScopedRecords]);

  const uniqueProducts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    dateScopedRecords.forEach((r) => {
      const p = r.product || 'Other';
      counts[p] = (counts[p] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([val, count]) => ({
        value: val,
        label: val,
        count,
      }))
      .sort((a, b) => {
        const rankDiff = getProductOrderRank(a.value) - getProductOrderRank(b.value);
        return rankDiff !== 0 ? rankDiff : a.value.localeCompare(b.value);
      });
  }, [dateScopedRecords]);

  // Filtered & Sorted records
  const filteredRecords = React.useMemo(() => {
    const hasExplicitProductFilter = Boolean(columnFilters.product && columnFilters.product.size > 0);
    let result = dateScopedRecords.filter((rec) => {
      const isReturn = Boolean(rec.isDebitNote || rec.taxableAmount < 0);
      if (!showReturnsInTable && isReturn) return false;

      if (!hasExplicitProductFilter) {
        const prodUpper = (rec.product || '').trim().toUpperCase();
        const isFuelProduct =
          prodUpper === 'PETROL' ||
          prodUpper === 'DIESEL' ||
          prodUpper === 'MS' ||
          prodUpper === 'HSD';
        if (activeSubTab === 'fuel' && !isFuelProduct) return false;
        if (activeSubTab === 'other' && isFuelProduct) return false;
      }

      // Global search
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const matchBill = (rec.chalanNo || rec.nocInvoiceNo || '').toLowerCase().includes(term);
        const matchSupplier = (rec.supplier || '').toLowerCase().includes(term);
        const matchPan = (rec.pan || '').toLowerCase().includes(term);
        const dual = formatRegisterDualDates(rec.nepaliDate, rec.date);
        const matchNepaliDate = (rec.nepaliDate || rec.date || rec.month || '').toLowerCase().includes(term) || dual.bs.toLowerCase().includes(term) || dual.ad.toLowerCase().includes(term);
        const matchProduct = (rec.product || '').toLowerCase().includes(term);
        const matchDetail = (rec.productDetail || rec.notes || rec.depot || '').toLowerCase().includes(term);
        if (!matchBill && !matchSupplier && !matchPan && !matchNepaliDate && !matchProduct && !matchDetail) return false;
      }

      // Column filters
      if (columnFilters.supplier && columnFilters.supplier.size > 0) {
        if (!columnFilters.supplier.has(rec.supplier || 'Nepal Oil Corporation')) return false;
      }
      if (columnFilters.pan && columnFilters.pan.size > 0) {
        if (!columnFilters.pan.has(rec.pan || 'No PAN')) return false;
      }
      if (columnFilters.product && columnFilters.product.size > 0) {
        if (!columnFilters.product.has(rec.product || 'Other')) return false;
      }

      return true;
    });

    // Excel Column Sorting
    if (sortKey && sortDir) {
      result = [...result].sort((a, b) => {
        let cmp = 0;
        if (sortKey === 'sn') {
          cmp = (a.sn || 0) - (b.sn || 0);
        } else if (sortKey === 'nepaliDate') {
          const da = formatRegisterDualDates(a.nepaliDate, a.date);
          const db = formatRegisterDualDates(b.nepaliDate, b.date);
          cmp = (da.bs || a.month || '').localeCompare(db.bs || b.month || '') || da.ad.localeCompare(db.ad);
          if (cmp === 0) cmp = compareBillNumbersChronologically(a.chalanNo || a.nocInvoiceNo, b.chalanNo || b.nocInvoiceNo);
          if (cmp === 0) cmp = (a.sn || 0) - (b.sn || 0);
        } else if (sortKey === 'chalanNo') {
          cmp = compareBillNumbersChronologically(a.chalanNo || a.nocInvoiceNo, b.chalanNo || b.nocInvoiceNo);
        } else if (sortKey === 'supplier') {
          cmp = (a.supplier || '').localeCompare(b.supplier || '');
        } else if (sortKey === 'pan') {
          cmp = (a.pan || '').localeCompare(b.pan || '');
        } else if (sortKey === 'product') {
          const rankCmp = getProductOrderRank(a.product) - getProductOrderRank(b.product);
          const prodCmp = rankCmp !== 0 ? rankCmp : (a.product || '').localeCompare(b.product || '');
          if (prodCmp !== 0) {
            return sortDir === 'asc' ? prodCmp : -prodCmp;
          }
          // Within the same product group, always keep latest date on top
          const da = formatRegisterDualDates(a.nepaliDate, a.date);
          const db = formatRegisterDualDates(b.nepaliDate, b.date);
          const dateDesc = (db.bs || b.month || '').localeCompare(da.bs || a.month || '') || db.ad.localeCompare(da.ad);
          if (dateDesc !== 0) return dateDesc;
          return compareBillNumbersChronologically(b.chalanNo || b.nocInvoiceNo, a.chalanNo || a.nocInvoiceNo);
        } else if (sortKey === 'quantityL') {
          cmp = a.quantityL - b.quantityL;
        } else if (sortKey === 'baseRate') {
          cmp = (a.baseRate || 0) - (b.baseRate || 0);
        } else if (sortKey === 'taxableAmount') {
          cmp = a.taxableAmount - b.taxableAmount;
        } else if (sortKey === 'vatAmount') {
          cmp = a.vatAmount - b.vatAmount;
        } else if (sortKey === 'netAmount') {
          cmp = (a.taxableAmount + a.vatAmount) - (b.taxableAmount + b.vatAmount);
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }

    return result;
  }, [dateScopedRecords, activeSubTab, showReturnsInTable, searchTerm, columnFilters, sortKey, sortDir]);

  // Subtotals for filtered records (Net: regular purchases minus purchase returns/debit notes)
  const totalsQuantity = filteredRecords.reduce(
    (s, r) => s + (r.isDebitNote || r.taxableAmount < 0 ? -Math.abs(r.quantityL) : r.quantityL),
    0
  );
  const totalsTaxable = filteredRecords.reduce((s, r) => s + r.taxableAmount, 0);
  const totalsVat = filteredRecords.reduce((s, r) => s + r.vatAmount, 0);
  const totalsGross = totalsTaxable + totalsVat;

  // Dynamic calculation strictly from actual uploaded/entered purchase records in selected date range
  const regularPurchases = dateScopedRecords.filter((r) => !r.isDebitNote && r.taxableAmount >= 0);
  const debitNotes = dateScopedRecords.filter((r) => Boolean(r.isDebitNote || r.taxableAmount < 0));

  const grossTaxablePurchases = regularPurchases.reduce((s, r) => s + r.taxableAmount, 0);
  const grossReturns = debitNotes.reduce((s, r) => s + Math.abs(r.taxableAmount), 0);
  const netTaxable = grossTaxablePurchases - grossReturns;

  const dieselPurchaseVol = regularPurchases
    .filter((r) => r.product === 'Diesel' || r.product === 'HSD')
    .reduce((s, r) => s + r.quantityL, 0);
  const dieselReturnVol = debitNotes
    .filter((r) => r.product === 'Diesel' || r.product === 'HSD')
    .reduce((s, r) => s + Math.abs(r.quantityL), 0);
  const dieselVolume = dieselPurchaseVol;
  const dieselNet = dieselPurchaseVol - dieselReturnVol;

  const petrolPurchaseVol = regularPurchases
    .filter((r) => r.product === 'Petrol' || r.product === 'MS')
    .reduce((s, r) => s + r.quantityL, 0);
  const petrolReturnVol = debitNotes
    .filter((r) => r.product === 'Petrol' || r.product === 'MS')
    .reduce((s, r) => s + Math.abs(r.quantityL), 0);
  const petrolVolume = petrolPurchaseVol;
  const petrolNet = petrolPurchaseVol - petrolReturnVol;

  const tablePool = showReturnsInTable ? dateScopedRecords : regularPurchases;
  const fuelPurchasesCount = tablePool.filter((r) => {
    const prodUpper = (r.product || '').trim().toUpperCase();
    return (
      prodUpper === 'PETROL' ||
      prodUpper === 'DIESEL' ||
      prodUpper === 'MS' ||
      prodUpper === 'HSD'
    );
  }).length;
  const otherPurchasesCount = tablePool.length - fuelPurchasesCount;

  const purchaseGroupingAdapter = React.useMemo(
    () => ({
      getId: (r: PurchaseRecord) => r.id,
      getBillNo: (r: PurchaseRecord) => r.chalanNo || r.nocInvoiceNo || '',
      getPartyName: (r: PurchaseRecord) => r.supplier || 'Nepal Oil Corporation',
      getPartyPan: (r: PurchaseRecord) => r.pan || '-',
      getProduct: (r: PurchaseRecord) => r.product || 'Other',
      getNepaliDate: (r: PurchaseRecord) => r.nepaliDate || r.date || r.month || '',
      getAdDate: (r: PurchaseRecord) => r.date || '',
      getMonthHint: (r: PurchaseRecord) => r.month,
      getSignedQty: (r: PurchaseRecord) =>
        r.isDebitNote || r.taxableAmount < 0 ? -Math.abs(r.quantityL) : r.quantityL,
      getTaxable: (r: PurchaseRecord) => r.taxableAmount,
      getVat: (r: PurchaseRecord) => r.vatAmount,
    }),
    []
  );

  const groupedInvoiceRows = React.useMemo<GroupedSummaryRow<PurchaseRecord>[]>(() => {
    if (viewMode !== 'invoices' || !isGrouped) return [];
    return groupRowsByInvoice(filteredRecords, purchaseGroupingAdapter);
  }, [viewMode, isGrouped, filteredRecords, purchaseGroupingAdapter]);

  const groupedMonthRows = React.useMemo<GroupedSummaryRow<PurchaseRecord>[]>(() => {
    if (viewMode !== 'month') return [];
    return groupRowsByMonth(filteredRecords, purchaseGroupingAdapter, !isGrouped);
  }, [viewMode, isGrouped, filteredRecords, purchaseGroupingAdapter]);

  const groupedSupplierRows = React.useMemo<GroupedSummaryRow<PurchaseRecord>[]>(() => {
    if (viewMode !== 'supplier') return [];
    return groupRowsByParty(filteredRecords, purchaseGroupingAdapter, !isGrouped, 'Nepal Oil Corporation');
  }, [viewMode, isGrouped, filteredRecords, purchaseGroupingAdapter]);

  const getPurchaseProductDetail = (row: PurchaseRecord): string => {
    const prodUpper = (row.product || '').trim().toUpperCase();
    const isFuel =
      prodUpper === 'PETROL' ||
      prodUpper === 'DIESEL' ||
      prodUpper === 'MS' ||
      prodUpper === 'HSD';

    const detail = (row.productDetail || '').trim();
    const isRedundantFuelDetail = (() => {
      if (!detail) return true;
      if (detail.toLowerCase() === (row.product || '').trim().toLowerCase()) return true;
      if (!isFuel) return false;
      const isDiesel = prodUpper === 'DIESEL' || prodUpper === 'HSD';
      const tokens = detail.toUpperCase().split(/[\s\-/()·]+/).filter(Boolean);
      const allowed = isDiesel
        ? new Set(['DIESEL', 'HSD', 'BS', 'VI', 'IV'])
        : new Set(['PETROL', 'MS', 'BS', 'VI', 'IV']);
      return tokens.length > 0 && tokens.every((t) => allowed.has(t));
    })();

    if (!isRedundantFuelDetail) {
      return detail;
    }
    if (!isFuel) {
      if (row.notes && row.notes.trim()) {
        const cleaned = row.notes
          .replace(/^NOC Sales Invoice\s*\(Other\)\s*-\s*/i, 'NOC Invoice · ')
          .trim();
        return cleaned;
      }
      if (row.depot && row.depot.trim()) {
        return `Branch: ${row.depot.trim()}`;
      }
    }
    return '';
  };

  return (
    <div className="space-y-4">
      {/* 5 Pastel KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {/* Card 1: GROSS TAXABLE PURCHASES */}
        <div className="bg-[#f4f7fc] dark:bg-slate-900 border border-[#e2e8f0] dark:border-slate-800 rounded-2xl p-4 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-slate-500 tracking-wider uppercase">
              GROSS TAXABLE PURCHASES
            </span>
            <div className="w-7 h-7 rounded-full bg-indigo-100 dark:bg-indigo-950/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <ShoppingCart className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight">
            Rs. {formatRs(grossTaxablePurchases)}
          </div>
          <div className="text-xs text-slate-500 font-medium mt-1">
            {regularPurchases.length} Invoices ({regularPurchases.length} Lines)
          </div>
        </div>

        {/* Card 2: GROSS RETURNS (DN) */}
        <div className="bg-[#fff5f5] dark:bg-slate-900 border border-[#fed7d7] dark:border-rose-950/60 rounded-2xl p-4 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 tracking-wider uppercase">
              GROSS RETURNS (DN)
            </span>
            <div className="w-7 h-7 rounded-full bg-rose-100 dark:bg-rose-950/60 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-xl font-black text-rose-600 dark:text-rose-400 font-mono tracking-tight">
            Rs. {formatRs(grossReturns)}
          </div>
          <div className="text-xs text-rose-500 font-medium mt-1">
            {debitNotes.length} Debit Notes
          </div>
        </div>

        {/* Card 3: NET TAXABLE PURCHASES */}
        <div className="bg-[#f0fdf4] dark:bg-slate-900 border border-[#bbf7d0] dark:border-emerald-950/60 rounded-2xl p-4 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 tracking-wider uppercase">
              NET TAXABLE PURCHASES
            </span>
            <span className="text-[10px] font-black uppercase tracking-wider bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 rounded">
              VAT SYNC
            </span>
          </div>
          <div className="text-xl font-black text-emerald-700 dark:text-emerald-400 font-mono tracking-tight">
            Rs. {formatRs(netTaxable)}
          </div>
          <div className="text-xs text-emerald-600/90 dark:text-emerald-400 font-medium mt-1">
            Matches Monthly VAT Register (Net)
          </div>
        </div>

        {/* Card 4: DIESEL VOLUME */}
        <div className="bg-[#fefce8] dark:bg-slate-900 border border-[#fef08a] dark:border-amber-950/60 rounded-2xl p-4 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300 tracking-wider uppercase">
              DIESEL VOLUME
            </span>
            <div className="w-7 h-7 rounded-full bg-amber-100 dark:bg-amber-950/60 flex items-center justify-center text-amber-700 dark:text-amber-400">
              <Fuel className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight">
            {formatLiters(dieselVolume)} Ltr
          </div>
          <div className="text-xs text-slate-500 font-medium mt-1">
            Net: {formatLiters(dieselNet)} Ltr
          </div>
        </div>

        {/* Card 5: PETROL VOLUME */}
        <div className="bg-[#f0f9ff] dark:bg-slate-900 border border-[#bae6fd] dark:border-sky-950/60 rounded-2xl p-4 shadow-xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-sky-800 dark:text-sky-300 tracking-wider uppercase">
              PETROL VOLUME
            </span>
            <div className="w-7 h-7 rounded-full bg-sky-100 dark:bg-sky-950/60 flex items-center justify-center text-sky-600 dark:text-sky-400">
              <Fuel className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight">
            {formatLiters(petrolVolume)} Ltr
          </div>
          <div className="text-xs text-slate-500 font-medium mt-1">
            Net: {formatLiters(petrolNet)} Ltr
          </div>
        </div>
      </div>

      {/* Date Range & Tool Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
        {/* Date Range selectors */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-tight">
            DATE RANGE (AD):
          </span>
          <label className="flex items-center gap-1.5 font-mono font-bold text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1 focus-within:border-sky-500 transition cursor-pointer">
            <input
              type="date"
              value={effectiveStartAd}
              max={effectiveEndAd}
              onChange={(e) => handleStartDateInput(e.target.value)}
              aria-label="Start Date (AD)"
              className="bg-transparent font-mono font-bold text-xs text-slate-900 dark:text-white focus:outline-none cursor-pointer"
            />
          </label>
          <span className="text-slate-400">-</span>
          <label className="flex items-center gap-1.5 font-mono font-bold text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1 focus-within:border-sky-500 transition cursor-pointer">
            <input
              type="date"
              value={effectiveEndAd}
              min={effectiveStartAd}
              onChange={(e) => handleEndDateInput(e.target.value)}
              aria-label="End Date (AD)"
              className="bg-transparent font-mono font-bold text-xs text-slate-900 dark:text-white focus:outline-none cursor-pointer"
            />
          </label>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1 hidden sm:block" />

          <span className="text-slate-500 font-semibold">BS:</span>
          <button
            type="button"
            onClick={() => setIsCalendarModalOpen(true)}
            title="Click to view official 12-month BS ↔ AD conversion table"
            className="flex items-center gap-1.5 font-mono text-slate-800 dark:text-slate-200 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1 font-bold transition cursor-pointer group"
          >
            <span>{bsStartInfo.bsDate} - {bsEndInfo.bsDate}</span>
            <Calendar className="w-3.5 h-3.5 text-indigo-500 group-hover:scale-110 transition-transform" />
          </button>

          <span
            className={`text-[10px] px-2 py-0.5 rounded font-bold border ${
              isFullFyRange
                ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800'
                : 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border-sky-200 dark:border-sky-800'
            }`}
          >
            {rangeBadgeLabel}
          </span>

          {!isFullFyRange && onResetDateRange && (
            <button
              type="button"
              onClick={onResetDateRange}
              title="Reset date range to full Fiscal Year"
              className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5 cursor-pointer"
            >
              <X className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>

        {/* Action Buttons: Sync NOC, Import, Export, Invoices/Month/Supplier, Grouped */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onOpenNocSync}
            title={`Sync ${fiscalYear} purchases from NOC Dealer Portal (${bsStartInfo.bsDate} → ${bsEndInfo.bsDate} / ${effectiveStartAd} → ${effectiveEndAd})`}
            className="flex items-center gap-1.5 bg-sky-600 hover:bg-sky-700 text-white px-3.5 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync NOC</span>
          </button>

          <div className="relative group">
            <button
              onClick={onOpenImportModal}
              className="flex items-center gap-1.5 bg-[#0c192c] hover:bg-[#132540] text-white px-3.5 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import</span>
              <ChevronDown className="w-3 h-3 text-slate-300" />
            </button>
          </div>

          <div className="relative group">
            <button
              onClick={() => exportPurchaseRegisterToExcel(filteredRecords, company, fiscalYear)}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 px-3.5 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" />
              <span>Export</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>
          </div>

          {/* Group View Switches */}
          <div className="bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl flex items-center text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200/60 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('invoices')}
              title="View purchase invoices"
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg transition cursor-pointer ${
                viewMode === 'invoices' ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs font-bold' : ''
              }`}
            >
              <FileText className="w-3 h-3" />
              <span>Invoices</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('month')}
              title="Group purchases by Nepali fiscal month"
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg transition cursor-pointer ${
                viewMode === 'month' ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs font-bold' : ''
              }`}
            >
              <Calendar className="w-3 h-3" />
              <span>Month</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('supplier')}
              title="Group purchases by supplier"
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg transition cursor-pointer ${
                viewMode === 'supplier' ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs font-bold' : ''
              }`}
            >
              <span>Supplier</span>
            </button>
          </div>

          {/* Grouped Button */}
          <button
            type="button"
            onClick={() => setIsGrouped(!isGrouped)}
            title={
              viewMode === 'invoices'
                ? 'Toggle consolidation of multi-line bills sharing the same invoice number'
                : 'Toggle between combined group rows (ON) and product-split breakdown rows (OFF)'
            }
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer ${
              isGrouped
                ? 'bg-[#0c192c] text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Grouped</span>
          </button>
        </div>

        <div className="w-full pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>Last Synced:</span>
            <span className="font-semibold text-slate-700 dark:text-slate-200 font-mono">
              {lastSyncedAt > 0
                ? new Date(lastSyncedAt).toLocaleString('en-US', {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })
                : 'Not synced yet'}
            </span>
          </div>
        </div>
      </div>

      {/* Sub-bar: Fuel Purchases / Other Purchases & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveSubTab('all')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'all'
                ? 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <span>All</span>
            <span className="bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] px-2 py-0.2 rounded-full font-bold">
              {tablePool.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('fuel')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'fuel'
                ? 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <span>Fuel Purchases (Petrol & Diesel)</span>
            <span className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 text-[11px] px-2 py-0.2 rounded-full font-bold">
              {fuelPurchasesCount} Invoices
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('other')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'other'
                ? 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <span>Other Purchases</span>
            <span className="bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] px-1.5 py-0.2 rounded-full font-bold">
              {otherPurchasesCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('noc_portal')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'noc_portal'
                ? 'bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <Globe className="w-3.5 h-3.5 text-amber-600" />
            <span>NOC Portal</span>
            <span className="bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[10px] px-1.5 py-0.2 rounded-full font-bold">
              Invoices &amp; Ledger
            </span>
          </button>

          {activeSubTab !== 'noc_portal' && debitNotes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowReturnsInTable(!showReturnsInTable)}
              title="Purchase Returns are tracked in Return Register. Toggle to include/exclude negative debit notes in this table."
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                showReturnsInTable
                  ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                  : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <ArrowLeftRight className="w-3 h-3" />
              <span>{showReturnsInTable ? `Showing Returns (${debitNotes.length})` : `Invoices Only (Excl. ${debitNotes.length} Returns)`}</span>
            </button>
          )}
        </div>

        {/* Search, Record Bill & Clear Register */}
        {activeSubTab !== 'noc_portal' && (
          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
            <div className="relative min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search purchases..."
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-slate-400 shadow-xs"
              />
            </div>

            <button
              onClick={onOpenManualEntry}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-xs shrink-0 cursor-pointer"
            >
              <span>+ Record Bill</span>
            </button>

            {records.length > 0 && (
              <button
                type="button"
                onClick={() => setIsClearConfirmOpen(true)}
                title="Delete all vouchers in this station's Purchase Register"
                className="flex items-center gap-1.5 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-950/70 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 px-3 py-1.5 rounded-xl text-xs font-bold transition shadow-xs shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Register</span>
              </button>
            )}
          </div>
        )}
      </div>

      {activeSubTab === 'noc_portal' ? (
        <NocPortalTabView
          company={company}
          fiscalYear={fiscalYear}
          dateRange={{ startAd: effectiveStartAd, endAd: effectiveEndAd }}
          onDateRangeChange={onDateRangeChange}
        />
      ) : (
      /* Main High-Density Data Table */
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        {/* Totals Strip (Excel Subtotal Bar) */}
        <div className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-bold">
          <div className="flex items-center gap-3">
            <span className="text-slate-900 dark:text-white uppercase tracking-wider">TOTALS</span>
            <span className="text-[11px] font-normal text-slate-500 font-sans">
              {viewMode === 'month'
                ? `(${groupedMonthRows.length} month ${isGrouped ? 'groups' : 'product rows'} · ${filteredRecords.length} of ${tablePool.length} ${showReturnsInTable ? 'records' : 'invoices'})`
                : viewMode === 'supplier'
                ? `(${groupedSupplierRows.length} supplier ${isGrouped ? 'groups' : 'product rows'} · ${filteredRecords.length} of ${tablePool.length} ${showReturnsInTable ? 'records' : 'invoices'})`
                : isGrouped && groupedInvoiceRows.length !== filteredRecords.length
                ? `(${groupedInvoiceRows.length} invoices · ${filteredRecords.length} of ${tablePool.length} lines shown)`
                : `(${filteredRecords.length} of ${tablePool.length} ${showReturnsInTable ? 'records' : 'invoices'} shown)`}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearAllFilters}
                className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 font-semibold cursor-pointer"
              >
                <X className="w-3 h-3" />
                <span>Reset Excel Filters</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-6 font-mono text-[11px] sm:text-xs">
            <span className="text-slate-700 dark:text-slate-300">
              Qty: <strong className="text-slate-900 dark:text-white">{formatLiters(totalsQuantity)} L</strong>
            </span>
            <span className="text-slate-700 dark:text-slate-300">
              Taxable: <strong className="text-slate-900 dark:text-white">Rs. {formatRs(totalsTaxable)}</strong>
            </span>
            <span className="text-slate-700 dark:text-slate-300">
              VAT: <strong className="text-emerald-600 dark:text-emerald-400">Rs. {formatRs(totalsVat)}</strong>
            </span>
            <span className="text-slate-700 dark:text-slate-300">
              Total: <strong className="text-slate-900 dark:text-white">Rs. {formatRs(totalsGross)}</strong>
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          {viewMode === 'invoices' ? (
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                  <th className="py-1.5 px-2.5 w-14 text-center">
                    <ExcelColumnHeader
                      title="S.NO."
                      columnKey="sn"
                      align="center"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      isNumeric
                    />
                  </th>
                  <th className="py-1.5 px-2.5">
                    <ExcelColumnHeader
                      title="DATE (BS/AD)"
                      columnKey="nepaliDate"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                    />
                  </th>
                  <th className="py-1.5 px-2.5">
                    <ExcelColumnHeader
                      title="BILL / INVOICE NO"
                      columnKey="chalanNo"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                    />
                  </th>
                  <th className="py-1.5 px-2.5">
                    <ExcelColumnHeader
                      title="SUPPLIER NAME (PARTICULARS)"
                      columnKey="supplier"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      uniqueValues={uniqueSuppliers}
                      selectedFilterValues={columnFilters.supplier}
                      onFilterChange={(v) => handleFilterChange('supplier', v)}
                    />
                  </th>
                  <th className="py-1.5 px-2.5">
                    <ExcelColumnHeader
                      title="SUPPLIER PAN/VAT"
                      columnKey="pan"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      uniqueValues={uniquePans}
                      selectedFilterValues={columnFilters.pan}
                      onFilterChange={(v) => handleFilterChange('pan', v)}
                    />
                  </th>
                  <th className="py-1.5 px-2.5">
                    <ExcelColumnHeader
                      title="PRODUCT"
                      columnKey="product"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      uniqueValues={uniqueProducts}
                      selectedFilterValues={columnFilters.product}
                      onFilterChange={(v) => handleFilterChange('product', v)}
                      sortAscLabel="Sort: Petrol → Diesel → Other"
                      sortDescLabel="Sort: Other → Diesel → Petrol"
                    />
                  </th>
                  <th className="py-1.5 px-2.5 text-right">
                    <ExcelColumnHeader
                      title="QUANTITY (LTR)"
                      columnKey="quantityL"
                      align="right"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      isNumeric
                    />
                  </th>
                  <th className="py-1.5 px-2.5 text-right">
                    <ExcelColumnHeader
                      title="RATE (RS.)"
                      columnKey="baseRate"
                      align="right"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      isNumeric
                    />
                  </th>
                  <th className="py-1.5 px-2.5 text-right">
                    <ExcelColumnHeader
                      title="TAXABLE AMT (RS.)"
                      columnKey="taxableAmount"
                      align="right"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      isNumeric
                    />
                  </th>
                  <th className="py-1.5 px-2.5 text-right">
                    <ExcelColumnHeader
                      title="VAT (13%) (RS.)"
                      columnKey="vatAmount"
                      align="right"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      isNumeric
                    />
                  </th>
                  <th className="py-1.5 px-2.5 text-right">
                    <ExcelColumnHeader
                      title="NET AMT (RS.)"
                      columnKey="netAmount"
                      align="right"
                      currentSortKey={sortKey}
                      currentSortDir={sortDir}
                      onSort={handleSort}
                      isNumeric
                    />
                  </th>
                </tr>
              </thead>
              <tbody key={`${activeSubTab}-${isGrouped ? 'grp' : 'flat'}`} className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-12 text-center text-slate-400 dark:text-slate-500">
                      <div className="max-w-md mx-auto space-y-2">
                        <p className="font-semibold text-sm text-slate-700 dark:text-slate-300">
                          {hasActiveFilters ? 'No Purchase Records Matching Filters' : 'No Purchase Records Recorded Yet'}
                        </p>
                        <p className="text-xs">
                          {hasActiveFilters
                            ? 'Try resetting your Excel column filters or search term to see records.'
                            : 'Import your purchase Excel/CSV file, sync from NOC portal, or click "+ Record Bill" to enter bills.'}
                        </p>
                        <div className="pt-2 flex items-center justify-center gap-2">
                          {hasActiveFilters ? (
                            <button
                              type="button"
                              onClick={handleClearAllFilters}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
                            >
                              Reset All Filters
                            </button>
                          ) : (
                            <button
                              onClick={onOpenImportModal}
                              className="bg-[#0c192c] hover:bg-[#132540] text-white px-4 py-1.5 rounded-xl text-xs font-bold shadow-xs transition"
                            >
                              Import Purchase Excel
                            </button>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : isGrouped ? (
                  groupedInvoiceRows.map((grp, idx) => {
                    const isMulti = grp.rows.length > 1;
                    const row = grp.rows[0];
                    const isExpanded = Boolean(expandedGroups[grp.key]);
                    const isNeg = grp.taxableAmount < 0 || grp.rows.every((r) => Boolean(r.isDebitNote));

                    return (
                      <React.Fragment key={`${grp.key}-${idx}`}>
                        <tr
                          onClick={isMulti ? () => toggleGroup(grp.key) : undefined}
                          className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition group ${
                            isMulti ? 'cursor-pointer bg-slate-50/40 dark:bg-slate-800/20' : ''
                          }`}
                        >
                          <td className="py-1.5 px-2.5 text-center text-slate-500 font-medium">
                            <div className="inline-flex items-center gap-1">
                              {isMulti &&
                                (isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                                ))}
                              <span>{!isMulti && row.sn ? row.sn : idx + 1}</span>
                            </div>
                          </td>
                          <td className="py-1.5 px-2.5">
                            {(() => {
                              const { bs, ad } = formatRegisterDualDates(row.nepaliDate, row.date);
                              return (
                                <div className="leading-tight font-mono whitespace-nowrap">
                                  <div className="font-semibold text-slate-900 dark:text-white">{bs || ad || row.month || '-'}</div>
                                  {bs && ad && (
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400">{ad}</div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-1.5 px-2.5 font-medium italic text-slate-700 dark:text-slate-300">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{row.chalanNo || row.nocInvoiceNo || '-'}</span>
                              {isMulti && (
                                <span className="not-italic px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold">
                                  {grp.rows.length} lines
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-2.5 font-semibold text-slate-900 dark:text-white">
                            {row.supplier || 'Nepal Oil Corporation'}
                          </td>
                          <td className="py-1.5 px-2.5 font-mono text-slate-600 dark:text-slate-400">
                            {row.pan || '-'}
                          </td>
                          <td className="py-1.5 px-2.5">
                            {isMulti ? (
                              <div className="flex flex-wrap items-center gap-1">
                                {grp.productBreakdown.map((pb) => (
                                  <span
                                    key={pb.product}
                                    className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                      pb.product === 'Petrol' || pb.product === 'MS'
                                        ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                                        : pb.product === 'Diesel' || pb.product === 'HSD'
                                        ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                        : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800'
                                    }`}
                                  >
                                    {pb.product} ({formatLiters(pb.qty)})
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <div className="flex flex-col items-start gap-0.5">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                    row.product === 'Petrol' || row.product === 'MS'
                                      ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                                      : row.product === 'Diesel' || row.product === 'HSD'
                                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                      : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800'
                                  }`}
                                >
                                  {row.product}
                                </span>
                                {(() => {
                                  const detail = getPurchaseProductDetail(row);
                                  return detail ? (
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight max-w-[240px]">
                                      {detail}
                                    </span>
                                  ) : null;
                                })()}
                              </div>
                            )}
                          </td>
                          <td
                            className={`py-1.5 px-2.5 text-right font-mono font-bold tabular-nums ${
                              isNeg ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {isMulti
                              ? `${grp.quantityL < 0 ? '-' : ''}${formatLiters(Math.abs(grp.quantityL))}`
                              : row.isDebitNote || row.taxableAmount < 0
                              ? `-${formatLiters(Math.abs(row.quantityL))}`
                              : formatLiters(row.quantityL)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                            {isMulti
                              ? grp.avgRate
                                ? grp.avgRate.toFixed(4)
                                : '-'
                              : row.baseRate
                              ? row.baseRate.toFixed(4)
                              : '-'}
                          </td>
                          <td
                            className={`py-1.5 px-2.5 text-right font-mono font-bold tabular-nums ${
                              isNeg ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {formatRs(grp.taxableAmount)}
                          </td>
                          <td
                            className={`py-1.5 px-2.5 text-right font-mono tabular-nums ${
                              isNeg ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {formatRs(grp.vatAmount)}
                          </td>
                          <td
                            className={`py-1.5 px-2.5 text-right font-mono font-bold tabular-nums ${
                              isNeg ? 'text-rose-600 dark:text-rose-400' : 'text-indigo-700 dark:text-indigo-300'
                            }`}
                          >
                            {formatRs(grp.taxableAmount + grp.vatAmount)}
                          </td>
                        </tr>
                        {isMulti &&
                          isExpanded &&
                          grp.rows.map((subRow, subIdx) => (
                            <tr
                              key={`${subRow.id}-sub-${subIdx}`}
                              className="bg-slate-50/70 dark:bg-slate-900/50 text-[11px]"
                            >
                              <td className="py-1 px-2.5 text-center text-slate-400">↳</td>
                              <td className="py-1 px-2.5">
                                {(() => {
                                  const { bs, ad } = formatRegisterDualDates(subRow.nepaliDate, subRow.date);
                                  return (
                                    <div className="leading-tight font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                                      <div>{bs || ad || subRow.month || '-'}</div>
                                      {bs && ad && <div className="text-[10px] text-slate-400">{ad}</div>}
                                    </div>
                                  );
                                })()}
                              </td>
                              <td className="py-1 px-2.5 font-mono text-slate-500 italic">{subRow.chalanNo || subRow.nocInvoiceNo || '-'}</td>
                              <td className="py-1 px-2.5 text-slate-600 dark:text-slate-400">{subRow.supplier || 'Nepal Oil Corporation'}</td>
                              <td className="py-1 px-2.5 font-mono text-slate-500">{subRow.pan || '-'}</td>
                              <td className="py-1 px-2.5">
                                <div className="flex flex-col items-start gap-0.5">
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                      subRow.product === 'Petrol' || subRow.product === 'MS'
                                        ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                                        : subRow.product === 'Diesel' || subRow.product === 'HSD'
                                        ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                        : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800'
                                    }`}
                                  >
                                    {subRow.product}
                                  </span>
                                  {(() => {
                                    const detail = getPurchaseProductDetail(subRow);
                                    return detail ? (
                                      <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight max-w-[240px]">
                                        {detail}
                                      </span>
                                    ) : null;
                                  })()}
                                </div>
                              </td>
                              <td
                                className={`py-1 px-2.5 text-right font-mono tabular-nums ${
                                  subRow.isDebitNote || subRow.taxableAmount < 0 ? 'text-rose-600' : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {subRow.isDebitNote || subRow.taxableAmount < 0
                                  ? `-${formatLiters(Math.abs(subRow.quantityL))}`
                                  : formatLiters(subRow.quantityL)}
                              </td>
                              <td className="py-1 px-2.5 text-right font-mono text-slate-500 tabular-nums">
                                {subRow.baseRate ? subRow.baseRate.toFixed(4) : '-'}
                              </td>
                              <td
                                className={`py-1 px-2.5 text-right font-mono tabular-nums ${
                                  subRow.isDebitNote || subRow.taxableAmount < 0 ? 'text-rose-600' : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {formatRs(subRow.taxableAmount)}
                              </td>
                              <td
                                className={`py-1 px-2.5 text-right font-mono tabular-nums ${
                                  subRow.isDebitNote || subRow.taxableAmount < 0 ? 'text-rose-600' : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {formatRs(subRow.vatAmount)}
                              </td>
                              <td
                                className={`py-1 px-2.5 text-right font-mono font-semibold tabular-nums ${
                                  subRow.isDebitNote || subRow.taxableAmount < 0 ? 'text-rose-600' : 'text-indigo-700 dark:text-indigo-300'
                                }`}
                              >
                                {formatRs(subRow.taxableAmount + subRow.vatAmount)}
                              </td>
                            </tr>
                          ))}
                      </React.Fragment>
                    );
                  })
                ) : (
                  filteredRecords.map((row, idx) => (
                    <tr
                      key={`${row.id}-${idx}`}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition group"
                    >
                      <td className="py-1.5 px-2.5 text-center text-slate-500 font-medium">
                        {row.sn || idx + 1}
                      </td>
                      <td className="py-1.5 px-2.5">
                        {(() => {
                          const { bs, ad } = formatRegisterDualDates(row.nepaliDate, row.date);
                          return (
                            <div className="leading-tight font-mono whitespace-nowrap">
                              <div className="font-semibold text-slate-900 dark:text-white">{bs || ad || row.month || '-'}</div>
                              {bs && ad && (
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">{ad}</div>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="py-1.5 px-2.5 font-medium italic text-slate-700 dark:text-slate-300">
                        {row.chalanNo || row.nocInvoiceNo || '-'}
                      </td>
                      <td className="py-1.5 px-2.5 font-semibold text-slate-900 dark:text-white">
                        {row.supplier || 'Nepal Oil Corporation'}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-600 dark:text-slate-400">
                        {row.pan || '-'}
                      </td>
                      <td className="py-1.5 px-2.5">
                        <div className="flex flex-col items-start gap-0.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              row.product === 'Petrol' || row.product === 'MS'
                                ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                                : row.product === 'Diesel' || row.product === 'HSD'
                                ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800'
                            }`}
                          >
                            {row.product}
                          </span>
                          {(() => {
                            const detail = getPurchaseProductDetail(row);
                            return detail ? (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight max-w-[240px]">
                                {detail}
                              </span>
                            ) : null;
                          })()}
                        </div>
                      </td>
                      <td
                        className={`py-1.5 px-2.5 text-right font-mono font-bold tabular-nums ${
                          row.isDebitNote || row.taxableAmount < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {row.isDebitNote || row.taxableAmount < 0
                          ? `-${formatLiters(Math.abs(row.quantityL))}`
                          : formatLiters(row.quantityL)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                        {row.baseRate ? row.baseRate.toFixed(4) : '-'}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 text-right font-mono font-bold tabular-nums ${
                          row.isDebitNote || row.taxableAmount < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {formatRs(row.taxableAmount)}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 text-right font-mono tabular-nums ${
                          row.isDebitNote || row.taxableAmount < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formatRs(row.vatAmount)}
                      </td>
                      <td
                        className={`py-1.5 px-2.5 text-right font-mono font-bold tabular-nums ${
                          row.isDebitNote || row.taxableAmount < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-indigo-700 dark:text-indigo-300'
                        }`}
                      >
                        {formatRs(row.taxableAmount + row.vatAmount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                  <th className="py-1.5 px-2.5 w-14 text-center">S.NO.</th>
                  <th className="py-1.5 px-2.5">
                    {viewMode === 'month' ? 'NEPALI MONTH' : 'SUPPLIER NAME (PARTICULARS)'}
                  </th>
                  <th className="py-1.5 px-2.5">
                    {viewMode === 'month' ? (isGrouped ? 'SUPPLIERS' : 'PRODUCT') : 'SUPPLIER PAN/VAT'}
                  </th>
                  <th className="py-1.5 px-2.5 text-center">INVOICES</th>
                  {viewMode === 'supplier' && <th className="py-1.5 px-2.5">LAST DATE (BS/AD)</th>}
                  <th className="py-1.5 px-2.5">PRODUCT BREAKDOWN</th>
                  <th className="py-1.5 px-2.5 text-right">QUANTITY (LTR)</th>
                  <th className="py-1.5 px-2.5 text-right">AVG RATE (RS.)</th>
                  <th className="py-1.5 px-2.5 text-right">TAXABLE AMT (RS.)</th>
                  <th className="py-1.5 px-2.5 text-right">VAT (13%) (RS.)</th>
                  <th className="py-1.5 px-2.5 text-right">NET AMT (RS.)</th>
                </tr>
              </thead>
              <tbody
                key={`${activeSubTab}-${viewMode}-${isGrouped ? 'grp' : 'split'}`}
                className="divide-y divide-slate-100 dark:divide-slate-800/80"
              >
                {(viewMode === 'month' ? groupedMonthRows : groupedSupplierRows).length === 0 ? (
                  <tr>
                    <td
                      colSpan={viewMode === 'supplier' ? 11 : 10}
                      className="py-10 text-center text-slate-400 dark:text-slate-500"
                    >
                      No purchase records to group for the current selection.
                    </td>
                  </tr>
                ) : (
                  (viewMode === 'month' ? groupedMonthRows : groupedSupplierRows).map((grp, idx) => {
                    const isExpanded = Boolean(expandedGroups[grp.key]);
                    const colCount = viewMode === 'supplier' ? 11 : 10;
                    return (
                      <React.Fragment key={grp.key}>
                        <tr
                          onClick={() => toggleGroup(grp.key)}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition cursor-pointer"
                        >
                          <td className="py-1.5 px-2.5 text-center text-slate-500 font-medium">
                            <div className="inline-flex items-center gap-1">
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                              )}
                              <span>{idx + 1}</span>
                            </div>
                          </td>
                          <td className="py-1.5 px-2.5 font-bold text-slate-900 dark:text-white">
                            {grp.label}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-600 dark:text-slate-400 font-mono">
                            {viewMode === 'month' ? grp.secondaryLabel : grp.pan || '-'}
                          </td>
                          <td className="py-1.5 px-2.5 text-center">
                            <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold">
                              {grp.invoiceCount}
                            </span>
                          </td>
                          {viewMode === 'supplier' && (
                            <td className="py-1.5 px-2.5">
                              {(() => {
                                const { bs, ad } = formatRegisterDualDates(grp.lastDate, grp.lastAdDate);
                                return (
                                  <div className="leading-tight font-mono whitespace-nowrap">
                                    <div className="font-medium text-slate-800 dark:text-slate-200">{bs || ad || '-'}</div>
                                    {bs && ad && <div className="text-[10px] text-slate-500 dark:text-slate-400">{ad}</div>}
                                  </div>
                                );
                              })()}
                            </td>
                          )}
                          <td className="py-1.5 px-2.5">
                            <div className="flex flex-wrap items-center gap-1">
                              {grp.productBreakdown.map((pb) => (
                                <span
                                  key={pb.product}
                                  className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                    pb.product === 'Petrol' || pb.product === 'MS'
                                      ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                                      : pb.product === 'Diesel' || pb.product === 'HSD'
                                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                      : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800'
                                  }`}
                                >
                                  {pb.product}: {formatLiters(pb.qty)} L
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                            {formatLiters(grp.quantityL)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                            {grp.avgRate ? grp.avgRate.toFixed(4) : '-'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                            {formatRs(grp.taxableAmount)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                            {formatRs(grp.vatAmount)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-bold text-indigo-700 dark:text-indigo-300 tabular-nums">
                            {formatRs(grp.totalAmount)}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr>
                            <td colSpan={colCount} className="bg-slate-50/80 dark:bg-slate-950/40 p-2.5">
                              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900">
                                <table className="w-full text-left text-[11px] border-collapse">
                                  <thead>
                                    <tr className="bg-slate-100/80 dark:bg-slate-800/80 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
                                      <th className="py-1.5 px-2.5">Date (BS/AD)</th>
                                      <th className="py-1.5 px-2.5">Bill / Invoice No</th>
                                      <th className="py-1.5 px-2.5">Supplier</th>
                                      <th className="py-1.5 px-2.5">Product</th>
                                      <th className="py-1.5 px-2.5 text-right">Qty (Ltr)</th>
                                      <th className="py-1.5 px-2.5 text-right">Rate</th>
                                      <th className="py-1.5 px-2.5 text-right">Taxable</th>
                                      <th className="py-1.5 px-2.5 text-right">VAT</th>
                                      <th className="py-1.5 px-2.5 text-right">Net Amt</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {grp.rows.map((sub, subIdx) => (
                                      <tr key={`${sub.id}-exp-${subIdx}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                                        <td className="py-1 px-2.5">
                                          {(() => {
                                            const { bs, ad } = formatRegisterDualDates(sub.nepaliDate, sub.date);
                                            return (
                                              <div className="leading-tight font-mono whitespace-nowrap">
                                                <div className="font-medium text-slate-800 dark:text-slate-200">{bs || ad || sub.month || '-'}</div>
                                                {bs && ad && <div className="text-[10px] text-slate-400">{ad}</div>}
                                              </div>
                                            );
                                          })()}
                                        </td>
                                        <td className="py-1 px-2.5 font-mono italic text-slate-700 dark:text-slate-300">
                                          {sub.chalanNo || sub.nocInvoiceNo || '-'}
                                        </td>
                                        <td className="py-1 px-2.5 text-slate-700 dark:text-slate-300">
                                          {sub.supplier || 'Nepal Oil Corporation'}
                                        </td>
                                        <td className="py-1 px-2.5">
                                          <span className="font-semibold text-slate-800 dark:text-slate-200">{sub.product}</span>
                                          {getPurchaseProductDetail(sub) && (
                                            <span className="ml-1.5 text-[10px] text-slate-500">
                                              ({getPurchaseProductDetail(sub)})
                                            </span>
                                          )}
                                        </td>
                                        <td className={`py-1 px-2.5 text-right font-mono tabular-nums ${sub.isDebitNote || sub.taxableAmount < 0 ? 'text-rose-600' : ''}`}>
                                          {sub.isDebitNote || sub.taxableAmount < 0
                                            ? `-${formatLiters(Math.abs(sub.quantityL))}`
                                            : formatLiters(sub.quantityL)}
                                        </td>
                                        <td className="py-1 px-2.5 text-right font-mono text-slate-500 tabular-nums">
                                          {sub.baseRate ? sub.baseRate.toFixed(4) : '-'}
                                        </td>
                                        <td className={`py-1 px-2.5 text-right font-mono font-semibold tabular-nums ${sub.isDebitNote || sub.taxableAmount < 0 ? 'text-rose-600' : ''}`}>
                                          {formatRs(sub.taxableAmount)}
                                        </td>
                                        <td className={`py-1 px-2.5 text-right font-mono tabular-nums ${sub.isDebitNote || sub.taxableAmount < 0 ? 'text-rose-600' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                          {formatRs(sub.vatAmount)}
                                        </td>
                                        <td className={`py-1 px-2.5 text-right font-mono font-semibold tabular-nums ${sub.isDebitNote || sub.taxableAmount < 0 ? 'text-rose-600' : 'text-indigo-700 dark:text-indigo-300'}`}>
                                          {formatRs(sub.taxableAmount + sub.vatAmount)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
      )}

      {/* Clear Purchase Register Confirmation Modal */}
      {isClearConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Delete Purchase Register?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  This will permanently remove all <strong>{records.length}</strong> purchase voucher(s) for <strong>{company.name}</strong>. Your Sales Register and station settings will not be affected.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsClearConfirmOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setIsClearConfirmOpen(false);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-xs transition cursor-pointer"
              >
                Yes, Delete All ({records.length})
              </button>
            </div>
          </div>
        </div>
      )}

      <NepalCalendarModal
        isOpen={isCalendarModalOpen}
        onClose={() => setIsCalendarModalOpen(false)}
      />
    </div>
  );
};
