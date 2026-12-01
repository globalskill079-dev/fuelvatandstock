import { NEPALI_MONTHS, getNepaliMonthFromRecord } from './vatAndStockCalculations';

export interface ProductBreakdownItem {
  product: string;
  qty: number;
  taxable: number;
}

export interface GroupedSummaryRow<T> {
  key: string;
  label: string;
  secondaryLabel?: string;
  pan?: string;
  lastDate?: string;
  lastAdDate?: string;
  invoiceCount: number;
  lineCount: number;
  quantityL: number;
  avgRate: number;
  taxableAmount: number;
  vatAmount: number;
  totalAmount: number;
  productBreakdown: ProductBreakdownItem[];
  rows: T[];
}

export interface GroupingAdapter<T> {
  getId: (item: T) => string;
  getBillNo: (item: T) => string;
  getPartyName: (item: T) => string;
  getPartyPan: (item: T) => string;
  getProduct: (item: T) => string;
  getNepaliDate: (item: T) => string;
  getAdDate: (item: T) => string;
  getMonthHint?: (item: T) => string | undefined;
  getSignedQty: (item: T) => number;
  getTaxable: (item: T) => number;
  getVat: (item: T) => number;
}

function buildBreakdown<T>(rows: T[], adapter: GroupingAdapter<T>): ProductBreakdownItem[] {
  const map = new Map<string, { qty: number; taxable: number }>();
  for (const r of rows) {
    const prod = (adapter.getProduct(r) || 'Other').trim();
    const existing = map.get(prod) || { qty: 0, taxable: 0 };
    existing.qty += adapter.getSignedQty(r);
    existing.taxable += adapter.getTaxable(r);
    map.set(prod, existing);
  }
  return Array.from(map.entries()).map(([product, val]) => ({
    product,
    qty: val.qty,
    taxable: val.taxable,
  }));
}

function countDistinctInvoices<T>(rows: T[], adapter: GroupingAdapter<T>): number {
  const keys = new Set<string>();
  rows.forEach((r, idx) => {
    const bill = (adapter.getBillNo(r) || '').trim();
    if (bill && bill !== '-') {
      keys.add(`bill:${bill.toUpperCase()}`);
    } else {
      keys.add(`id:${adapter.getId(r) || idx}`);
    }
  });
  return keys.size;
}

function summarizeGroup<T>(
  key: string,
  label: string,
  rows: T[],
  adapter: GroupingAdapter<T>,
  extra?: Partial<Pick<GroupedSummaryRow<T>, 'secondaryLabel' | 'pan' | 'lastDate' | 'lastAdDate'>>
): GroupedSummaryRow<T> {
  const quantityL = rows.reduce((s, r) => s + adapter.getSignedQty(r), 0);
  const taxableAmount = rows.reduce((s, r) => s + adapter.getTaxable(r), 0);
  const vatAmount = rows.reduce((s, r) => s + adapter.getVat(r), 0);
  const totalAmount = taxableAmount + vatAmount;
  const avgRate = quantityL !== 0 ? Math.abs(taxableAmount / quantityL) : 0;

  return {
    key,
    label,
    secondaryLabel: extra?.secondaryLabel,
    pan: extra?.pan,
    lastDate: extra?.lastDate,
    lastAdDate: extra?.lastAdDate,
    invoiceCount: countDistinctInvoices(rows, adapter),
    lineCount: rows.length,
    quantityL,
    avgRate,
    taxableAmount,
    vatAmount,
    totalAmount,
    productBreakdown: buildBreakdown(rows, adapter),
    rows,
  };
}

/**
 * Consolidates multi-line invoices sharing the same non-empty bill number.
 * Rows without a valid bill number (e.g. '-') remain individual rows so unrelated bills never merge.
 */
export function groupRowsByInvoice<T>(
  items: T[],
  adapter: GroupingAdapter<T>
): GroupedSummaryRow<T>[] {
  const buckets = new Map<string, { billLabel: string; rows: T[] }>();
  items.forEach((item, idx) => {
    const rawBill = (adapter.getBillNo(item) || '').trim();
    const hasValidBill = rawBill.length > 0 && rawBill !== '-';
    const bucketKey = hasValidBill
      ? `bill:${rawBill.toUpperCase()}`
      : `row:${adapter.getId(item) || idx}`;

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.rows.push(item);
    } else {
      buckets.set(bucketKey, { billLabel: hasValidBill ? rawBill : '-', rows: [item] });
    }
  });

  return Array.from(buckets.entries()).map(([key, bucket]) => {
    const first = bucket.rows[0];
    return summarizeGroup(key, bucket.billLabel, bucket.rows, adapter, {
      secondaryLabel: adapter.getPartyName(first),
      pan: adapter.getPartyPan(first),
      lastDate: adapter.getNepaliDate(first),
      lastAdDate: adapter.getAdDate(first),
    });
  });
}

/**
 * Groups rows by Nepali fiscal month (Shrawan .. Ashadh).
 * When splitByProduct is true (Grouped toggle OFF), splits each month into Month × Product rows.
 */
export function groupRowsByMonth<T>(
  items: T[],
  adapter: GroupingAdapter<T>,
  splitByProduct: boolean
): GroupedSummaryRow<T>[] {
  const buckets = new Map<string, { month: string; product?: string; rows: T[] }>();

  for (const item of items) {
    const month = getNepaliMonthFromRecord(
      adapter.getMonthHint ? adapter.getMonthHint(item) : undefined,
      adapter.getNepaliDate(item),
      adapter.getAdDate(item)
    );
    const prod = (adapter.getProduct(item) || 'Other').trim();
    const key = splitByProduct ? `month:${month}|prod:${prod}` : `month:${month}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.rows.push(item);
    } else {
      buckets.set(key, {
        month,
        product: splitByProduct ? prod : undefined,
        rows: [item],
      });
    }
  }

  const monthRank = (m: string) => {
    const idx = NEPALI_MONTHS.findIndex((nm) => nm.toLowerCase() === m.toLowerCase());
    return idx >= 0 ? idx : 99;
  };

  return Array.from(buckets.entries())
    .sort(([, a], [, b]) => {
      const mCmp = monthRank(a.month) - monthRank(b.month);
      if (mCmp !== 0) return mCmp;
      return (a.product || '').localeCompare(b.product || '');
    })
    .map(([key, bucket]) => {
      const parties = new Set(bucket.rows.map((r) => adapter.getPartyName(r).trim().toUpperCase()).filter(Boolean));
      const summary = summarizeGroup(key, bucket.month, bucket.rows, adapter, {
        secondaryLabel: bucket.product || `${parties.size} ${parties.size === 1 ? 'party' : 'parties'}`,
      });
      return summary;
    });
}

/**
 * Groups rows by Customer (Sales) or Supplier (Purchase), sorted by highest Taxable Amount descending.
 * When splitByProduct is true (Grouped toggle OFF), breaks each party down by Product.
 */
export function groupRowsByParty<T>(
  items: T[],
  adapter: GroupingAdapter<T>,
  splitByProduct: boolean,
  defaultPartyName: string
): GroupedSummaryRow<T>[] {
  const buckets = new Map<
    string,
    { partyLabel: string; pan: string; lastDate: string; lastAdDate: string; product?: string; rows: T[] }
  >();

  for (const item of items) {
    const partyLabel = (adapter.getPartyName(item) || defaultPartyName).trim() || defaultPartyName;
    const partyNorm = partyLabel.toUpperCase();
    const pan = (adapter.getPartyPan(item) || '').trim();
    const dateStr = (adapter.getNepaliDate(item) || '').trim().replace(/[/-]/g, '.');
    const adDateStr = (adapter.getAdDate(item) || '').trim();
    const prod = (adapter.getProduct(item) || 'Other').trim();

    const key = splitByProduct ? `party:${partyNorm}|prod:${prod}` : `party:${partyNorm}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.rows.push(item);
      if (!existing.pan && pan && pan !== '-') existing.pan = pan;
      if (dateStr > existing.lastDate || (!existing.lastDate && adDateStr > existing.lastAdDate)) {
        existing.lastDate = dateStr || existing.lastDate;
        existing.lastAdDate = adDateStr || existing.lastAdDate;
      }
    } else {
      buckets.set(key, {
        partyLabel,
        pan: pan || '-',
        lastDate: dateStr,
        lastAdDate: adDateStr,
        product: splitByProduct ? prod : undefined,
        rows: [item],
      });
    }
  }

  return Array.from(buckets.entries())
    .map(([key, bucket]) =>
      summarizeGroup(key, bucket.partyLabel, bucket.rows, adapter, {
        secondaryLabel: bucket.product,
        pan: bucket.pan,
        lastDate: bucket.lastDate,
        lastAdDate: bucket.lastAdDate,
      })
    )
    .sort((a, b) => Math.abs(b.taxableAmount) - Math.abs(a.taxableAmount));
}
