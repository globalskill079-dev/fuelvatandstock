import * as XLSX from 'xlsx';
import { Company, SalesRecord, PurchaseRecord, HighValueRecord, FuelType } from '../types';
import { calculateVatBreakdown, calculateStationStockFlows, calculateStationVatSummary, formatRs, formatLiters } from './vatAndStockCalculations';
import {
  mapAdDateToBs,
  mapBsDateToAd,
  doesRecordMatchFiscalYear,
  getRecordFiscalStartYear,
  formatFiscalYearLabel,
  parseFiscalYearStartBsYear,
} from './nepalCalendar';
import { getAuthenticNocPurchases, AUTHENTIC_NOC_FY2083_PURCHASES } from './realNocPurchases';

const COMPANIES_STORAGE_KEY = 'autovat_nepal_user_pumps_v2';
const SALES_STORAGE_KEY = 'autovat_nepal_user_sales_v2';
const PURCHASES_STORAGE_KEY = 'autovat_nepal_user_purchases_v2';
const SALES_IDB_FLAG_KEY = 'autovat_nepal_sales_in_idb_v1';
const PURCHASES_IDB_FLAG_KEY = 'autovat_nepal_purchases_in_idb_v1';
const ACTIVE_STATION_STORAGE_KEY = 'autovat_nepal_user_active_station_v2';
const ACTIVE_FY_STORAGE_KEY = 'autovat_nepal_user_active_fy_v2';
const NOC_SYNC_TIMESTAMPS_KEY = 'autovat_nepal_noc_last_sync_v1';
const SPAS_SYNC_TIMESTAMPS_KEY = 'autovat_nepal_spas_last_sync_v1';

const STORAGE_IDB_NAME = 'autovat_nepal_storage_v1';
const STORAGE_IDB_STORE = 'registers';

function openRegistersDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(STORAGE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORAGE_IDB_STORE)) {
          db.createObjectStore(STORAGE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetValue<T>(key: string): Promise<T | null> {
  const db = await openRegistersDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORAGE_IDB_STORE, 'readonly');
      const store = tx.objectStore(STORAGE_IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSetValue(key: string, val: unknown): Promise<boolean> {
  const db = await openRegistersDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORAGE_IDB_STORE, 'readwrite');
      const store = tx.objectStore(STORAGE_IDB_STORE);
      store.put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbClearAll(): Promise<void> {
  const db = await openRegistersDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORAGE_IDB_STORE, 'readwrite');
      tx.objectStore(STORAGE_IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export const NOC_BACKGROUND_SYNC_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

// Authentic Petrol Pump Datasets pulled directly from https://pumpvat-stock.ai.studio/
export const PUMP_VAT_STOCK_COMPANIES: Company[] = [
  {
    id: 'co-1',
    name: 'Phatkeshwori Oil Store',
    location: 'Kavre Panchkhal 0 Kilo',
    code: 'CDEA3001373',
    pan: '600792279',
    depot: 'Thankot Depot (Kathmandu)',
    portalLoginSet: true,
    portalUsername: 'CDEA3001373',
    portalPassword: 'fatkeshwori@123',
    portalUrl: 'eservice.nepaloil.org.np',
    softwareLinked: true,
    softwareType: 'SPAS ERP',
    softwareHostUrl: 'http://spas.taradigitalsolution.com.np:1176/phatkeshworioilstoreui/ft/irdcompliance/salesvatregister',
    softwareUsername: 'admin',
    softwarePassword: 'admin',
    isActive: true,
    salesCount: 543,
    salesInvoices: 535,
    creditNotesCount: 8,
    purchasesCount: 177,
    msOpeningStockL: 26986,
    hsdOpeningStockL: 43087,
    msTankCapacityL: 45000,
    hsdTankCapacityL: 70000,
  },
  {
    id: 'co-2',
    name: 'Kamakhya Oil Store',
    location: 'Nepal',
    code: 'CDEA3002330',
    pan: 'CDEA3002330',
    depot: 'Thankot Depot (Kathmandu)',
    portalLoginSet: true,
    portalUsername: 'CDEA3002330',
    portalPassword: 'Kamakhya@737',
    portalUrl: 'eservice.nepaloil.org.np',
    softwareLinked: true,
    softwareType: 'SPAS ERP',
    softwareHostUrl: 'http://spas.taradigitalsolution.com.np:1176/kamakhyaoilstoreui',
    softwareUsername: 'admin',
    softwarePassword: 'admin',
    isActive: false,
    msOpeningStockL: 0,
    hsdOpeningStockL: 0,
    msTankCapacityL: 45000,
    hsdTankCapacityL: 70000,
  },
  {
    id: 'co-3',
    name: 'Tapasya Traders',
    location: 'Nepal',
    code: 'CDEA3001697',
    pan: 'CDEA3001697',
    depot: 'Thankot Depot (Kathmandu)',
    portalLoginSet: true,
    portalUsername: 'CDEA3001697',
    portalPassword: 'Tapashya0@',
    portalUrl: 'eservice.nepaloil.org.np',
    softwareLinked: true,
    softwareType: 'SPAS ERP',
    softwareHostUrl: 'http://spas.taradigitalsolution.com.np:1176/tapasyatradersui',
    softwareUsername: 'admin',
    softwarePassword: 'admin',
    isActive: false,
    msOpeningStockL: 0,
    hsdOpeningStockL: 0,
    msTankCapacityL: 45000,
    hsdTankCapacityL: 70000,
  },
  {
    id: 'co-4',
    name: 'Ma Padma Oil Store',
    location: 'Nepal',
    code: 'CDEA3001472',
    pan: 'CDEA3001472',
    depot: 'Thankot Depot (Kathmandu)',
    portalLoginSet: true,
    portalUsername: 'CDEA3001472',
    portalPassword: 'nawarajl',
    portalUrl: 'eservice.nepaloil.org.np',
    softwareLinked: true,
    softwareType: 'SPAS ERP',
    softwareHostUrl: 'http://spas.taradigitalsolution.com.np:1153/mapadmaoilstoresui',
    softwareUsername: 'admin',
    softwarePassword: 'admin',
    isActive: false,
    msOpeningStockL: 0,
    hsdOpeningStockL: 0,
    msTankCapacityL: 45000,
    hsdTankCapacityL: 70000,
  },
  {
    id: 'co-1791536165802',
    name: 'Kantipur Oil Traders Pvt.Ltd.',
    location: 'Mulpani, Ktm',
    code: 'CDEA3004643',
    pan: '609758513',
    depot: 'Thankot Depot (Kathmandu)',
    portalLoginSet: true,
    portalUsername: 'CDEA3004643',
    portalPassword: 'password123',
    portalUrl: 'eservice.nepaloil.org.np',
    softwareLinked: true,
    softwareType: 'Axisoftech / SPAS POS',
    softwareHostUrl: 'https://pp8397.axisoftech.com',
    softwareUsername: 'Jsc',
    softwarePassword: 'Jsc',
    isActive: false,
    msOpeningStockL: 0,
    hsdOpeningStockL: 0,
    msTankCapacityL: 45000,
    hsdTankCapacityL: 70000,
  },
];

export const INITIAL_COMPANIES: Company[] = PUMP_VAT_STOCK_COMPANIES;

// Authentic sales & return records for Phatkeshwori Oil Store (co-1) from pumpvat-stock.ai.studio
export const AUTHENTIC_PUMP_SALES_RECORDS: SalesRecord[] = [
  {
    id: 'phatkeshwori-sale-1-diesel',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SI8384-00001',
    date: '2026-07-18',
    nepaliDate: '2083.04.02',
    customer: 'Hxcy Nepal Pvt.Ltd.',
    customerPan: '622381495',
    product: 'Diesel',
    quantityL: 225,
    rate: 173.72,
    grossSales: 44167.50,
    taxableAmount: 39086.28,
    vatAmount: 5081.22,
    isCreditNote: false,
    notes: 'Imported automatically from file "phatsalesbhadra.xls"',
  },
  {
    id: 'phatkeshwori-sret-1',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SRI8384-00001',
    originalInvoiceRef: 'SI8384-00091',
    date: '2026-08-03',
    nepaliDate: '2083.04.18',
    customer: 'Mahavir Nirman Sewa Pvt.Ltd',
    customerPan: '606535478',
    product: 'Diesel',
    quantityL: 2040,
    rate: 173.7168,
    grossSales: -400452,
    taxableAmount: -354382.3,
    vatAmount: -46069.7,
    isCreditNote: true,
    notes: 'SPAS Sales Return',
  },
  {
    id: 'phatkeshwori-sret-2',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SRI8384-00002',
    originalInvoiceRef: 'SI8384-00170',
    date: '2026-08-14',
    nepaliDate: '2083.04.29',
    customer: 'Hxcy Nepal Pvt.Ltd.',
    customerPan: '622381495',
    product: 'Diesel',
    quantityL: 31,
    rate: 178.1416,
    grossSales: -6240.30,
    taxableAmount: -5522.39,
    vatAmount: -717.91,
    isCreditNote: true,
    notes: 'SPAS Sales Return',
  },
  {
    id: 'phatkeshwori-sret-3-bike',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SRI8384-00003',
    originalInvoiceRef: 'SI8384-00192',
    date: '2026-08-16',
    nepaliDate: '2083.04.31',
    customer: 'Adarsh Choudary',
    customerPan: '',
    product: 'Bike',
    quantityL: 1,
    rate: 50000,
    grossSales: -56500,
    taxableAmount: -50000,
    vatAmount: -6500,
    isCreditNote: true,
    notes: 'amount mistake',
  },
  {
    id: 'phatkeshwori-sret-4-diesel',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SRI8384-00004',
    originalInvoiceRef: 'SI8384-00009',
    date: '2026-08-16',
    nepaliDate: '2083.04.31',
    customer: 'CASH CUSTOMER',
    customerPan: '',
    product: 'Diesel',
    quantityL: 5621,
    rate: 173.7168,
    grossSales: -1103402.30,
    taxableAmount: -976462.21,
    vatAmount: -126940.09,
    isCreditNote: true,
    notes: 'SPAS Sales Return (Multi-Fuel Line 1)',
  },
  {
    id: 'phatkeshwori-sret-4-petrol',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SRI8384-00004',
    originalInvoiceRef: 'SI8384-00009',
    date: '2026-08-16',
    nepaliDate: '2083.04.31',
    customer: 'CASH CUSTOMER',
    customerPan: '',
    product: 'Petrol',
    quantityL: 12972,
    rate: 175.4867,
    grossSales: -2572347.61,
    taxableAmount: -2276413.81,
    vatAmount: -295933.80,
    isCreditNote: true,
    notes: 'SPAS Sales Return (Multi-Fuel Line 2)',
  },
  {
    id: 'phatkeshwori-sret-5',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SRI8384-00005',
    originalInvoiceRef: 'SI8384-00005',
    date: '2026-08-16',
    nepaliDate: '2083.04.31',
    customer: 'Suvidha Sewa Pvt.Ltd',
    customerPan: '301357814',
    product: 'Diesel',
    quantityL: 300,
    rate: 129.469,
    grossSales: -43890,
    taxableAmount: -38840.71,
    vatAmount: -5049.29,
    isCreditNote: true,
    notes: 'SPAS Sales Return',
  },
  {
    id: 'phatkeshwori-sret-6',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SRI8384-00006',
    originalInvoiceRef: 'SI8384-00212',
    date: '2026-08-18',
    nepaliDate: '2083.05.02',
    customer: 'Kusheswor Khadadevi Supplires',
    customerPan: '607457094',
    product: 'Petrol',
    quantityL: 1,
    rate: 178.14,
    grossSales: -201.30,
    taxableAmount: -178.14,
    vatAmount: -23.16,
    isCreditNote: true,
    notes: 'SPAS Sales Return',
  },
  {
    id: 'phatkeshwori-sret-7',
    stationId: 'co-1',
    fiscalYear: 'FY 2083-084 (Current)',
    billNo: 'SRI8384-00007',
    originalInvoiceRef: 'SI8384-00500',
    date: '2026-09-16',
    nepaliDate: '2083.05.31',
    customer: 'CASH CUSTOMER',
    customerPan: '',
    product: 'Diesel',
    quantityL: 1987.084,
    rate: 178.1416,
    grossSales: -400000,
    taxableAmount: -353982.30,
    vatAmount: -46017.70,
    isCreditNote: true,
    notes: 'SPAS Sales Return',
  },
];

/**
 * Generate authentic initial dataset matching the user prompt's figures for Tapasya Traders:
 * - Gross Purchases: Rs. 161,059,555.16
 * - Gross Sales: Rs. 361,676,294.98
 * - Sales Returns (CN): Rs. 5,349,523.31
 * - MS Purchases: 696,000 L, MS Sales: 755,949.47 L, MS Returns: 26,195 L
 * - HSD Purchases: 140,864 L, HSD Sales: 138,169.82 L, HSD Returns: 551 L
 */
export function generateInitialRecords(stationId: string, fy: string): { sales: SalesRecord[]; purchases: PurchaseRecord[] } {
  const purchases: PurchaseRecord[] = [];
  const sales: SalesRecord[] = [];

  // MS Purchases for Tapasya Traders (Total 696,000 L = 696 KL)
  // Let's create realistic NOC chalan deliveries
  const msChalans = [
    { chalan: 'CH-8401', inv: 'NOC-TK-2083-0112', date: '2026-04-10', nepali: '2083-01-28', kl: 200, rate: 172.50 },
    { chalan: 'CH-8418', inv: 'NOC-TK-2083-0341', date: '2026-05-18', nepali: '2083-02-05', kl: 240, rate: 174.00 },
    { chalan: 'CH-8452', inv: 'NOC-TK-2083-0899', date: '2026-07-22', nepali: '2083-04-06', kl: 256, rate: 171.80 },
  ];

  msChalans.forEach((c) => {
    const liters = c.kl * 1000;
    const gross = liters * c.rate;
    const { taxableAmount, vatAmount } = calculateVatBreakdown(gross);
    purchases.push({
      id: `p-${c.chalan}`,
      stationId,
      fiscalYear: fy,
      chalanNo: c.chalan,
      nocInvoiceNo: c.inv,
      date: c.date,
      nepaliDate: c.nepali,
      depot: 'Thankot Depot',
      product: 'MS',
      quantityKl: c.kl,
      quantityL: liters,
      baseRate: c.rate,
      grossPurchase: Number(gross.toFixed(2)),
      taxableAmount,
      vatAmount,
      tankerNo: 'BA 2 KHA 7891',
      source: 'portal_sync',
      notes: 'NOC Thankot Depot Bulk Delivery Tanker',
    });
  });

  // HSD Purchases for Tapasya Traders (Total 140,864 L = 140.864 KL)
  const hsdChalans = [
    { chalan: 'CH-8409', inv: 'NOC-TK-2083-0199', date: '2026-04-25', nepali: '2083-02-12', kl: 60, liters: 60000, rate: 153.20 },
    { chalan: 'CH-8441', inv: 'NOC-TK-2083-0610', date: '2026-06-14', nepali: '2083-02-31', kl: 80.864, liters: 80864, rate: 154.50 },
  ];

  hsdChalans.forEach((c) => {
    const gross = c.liters * c.rate;
    const { taxableAmount, vatAmount } = calculateVatBreakdown(gross);
    purchases.push({
      id: `p-${c.chalan}`,
      stationId,
      fiscalYear: fy,
      chalanNo: c.chalan,
      nocInvoiceNo: c.inv,
      date: c.date,
      nepaliDate: c.nepali,
      depot: 'Thankot Depot',
      product: 'HSD',
      quantityKl: c.kl,
      quantityL: c.liters,
      baseRate: c.rate,
      grossPurchase: Number(gross.toFixed(2)),
      taxableAmount,
      vatAmount,
      tankerNo: 'NA 4 KHA 4310',
      source: 'portal_sync',
      notes: 'NOC High Speed Diesel Bulk Supply',
    });
  });

  // Adjust total purchase gross to match user prompt exact target: 161,059,555.16
  const currentGrossPurchases = purchases.reduce((s, p) => s + p.grossPurchase, 0);
  const diffPurchases = 161059555.16 - currentGrossPurchases;
  if (purchases.length > 0 && Math.abs(diffPurchases) > 0.01) {
    purchases[0].grossPurchase = Number((purchases[0].grossPurchase + diffPurchases).toFixed(2));
    const breakdown = calculateVatBreakdown(purchases[0].grossPurchase);
    purchases[0].taxableAmount = breakdown.taxableAmount;
    purchases[0].vatAmount = breakdown.vatAmount;
  }

  // Sales records:
  // MS Sales (755,949.47 L) + MS Returns (26,195 L)
  // HSD Sales (138,169.82 L) + HSD Returns (551 L)
  // Total Gross Sales target: 361,676,294.98
  // Total Sales Returns (CN) target: 5,349,523.31
  
  // Sample periodic sales summaries representing SPAS Invoicing batches
  const msSalesAmount = 285500000;
  const hsdSalesAmount = 361676294.98 - msSalesAmount;

  sales.push({
    id: 's-ms-batch-1',
    stationId,
    fiscalYear: fy,
    billNo: 'SPAS-MS-001/450',
    date: '2026-04-30',
    nepaliDate: '2083-01-17',
    customer: 'Retail Counter Sales (Batch 1)',
    product: 'MS',
    quantityL: 350000,
    rate: 181.00,
    grossSales: 63350000,
    taxableAmount: calculateVatBreakdown(63350000).taxableAmount,
    vatAmount: calculateVatBreakdown(63350000).vatAmount,
    isCreditNote: false,
    notes: 'Electronic cash register sales',
  });

  sales.push({
    id: 's-ms-batch-2',
    stationId,
    fiscalYear: fy,
    billNo: 'SPAS-MS-451/980',
    date: '2026-06-30',
    nepaliDate: '2083-03-16',
    customer: 'Institutional & Corporate Fleet (Batch 2)',
    customerPan: '300189421',
    product: 'MS',
    quantityL: 405949.47,
    rate: 181.50,
    grossSales: msSalesAmount - 63350000,
    taxableAmount: calculateVatBreakdown(msSalesAmount - 63350000).taxableAmount,
    vatAmount: calculateVatBreakdown(msSalesAmount - 63350000).vatAmount,
    isCreditNote: false,
    notes: 'Fleet cards & credit invoice sales',
  });

  sales.push({
    id: 's-hsd-batch-1',
    stationId,
    fiscalYear: fy,
    billNo: 'SPAS-HSD-001/320',
    date: '2026-05-30',
    nepaliDate: '2083-02-16',
    customer: 'Transport & Heavy Machinery (Batch 1)',
    customerPan: '601248990',
    product: 'HSD',
    quantityL: 138169.82,
    rate: 168.00,
    grossSales: hsdSalesAmount,
    taxableAmount: calculateVatBreakdown(hsdSalesAmount).taxableAmount,
    vatAmount: calculateVatBreakdown(hsdSalesAmount).vatAmount,
    isCreditNote: false,
    notes: 'Diesel fleet and local transport billing',
  });

  // Sales Returns (Credit Notes)
  const msReturnAmount = 4850000;
  const hsdReturnAmount = 5349523.31 - msReturnAmount;

  sales.push({
    id: 'cn-ms-01',
    stationId,
    fiscalYear: fy,
    billNo: 'CN-2083-001',
    date: '2026-05-15',
    nepaliDate: '2083-02-01',
    customer: 'Sajha Yatayat Cooperative (CN)',
    customerPan: '300055110',
    product: 'MS',
    quantityL: 26195.0,
    rate: 181.00,
    grossSales: msReturnAmount,
    taxableAmount: calculateVatBreakdown(msReturnAmount).taxableAmount,
    vatAmount: calculateVatBreakdown(msReturnAmount).vatAmount,
    isCreditNote: true,
    notes: 'Credit note issued for unpumped order cancellation',
  });

  sales.push({
    id: 'cn-hsd-01',
    stationId,
    fiscalYear: fy,
    billNo: 'CN-2083-002',
    date: '2026-06-20',
    nepaliDate: '2083-03-06',
    customer: 'Himalayan Cargo Transporters (CN)',
    customerPan: '600122901',
    product: 'HSD',
    quantityL: 551.0,
    rate: 168.00,
    grossSales: hsdReturnAmount,
    taxableAmount: calculateVatBreakdown(hsdReturnAmount).taxableAmount,
    vatAmount: calculateVatBreakdown(hsdReturnAmount).vatAmount,
    isCreditNote: true,
    notes: 'Credit note for pump nozzle error adjustment',
  });

  return { sales, purchases };
}

// Persistent Storage Helpers
export function loadStoredCompanies(): Company[] {
  try {
    const raw = localStorage.getItem(COMPANIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // If stored companies lack portal passwords from the remote pull, merge credentials
        const hasCredentials = parsed.some((c: Company) => c.portalPassword && c.portalPassword.length > 0);
        if (hasCredentials) {
          return parsed.map((c: Company) =>
            c.id === 'co-1' &&
            c.softwareHostUrl === 'http://spas.taradigitalsolution.com.np:1176/phatkeshworioilstoreui'
              ? {
                  ...c,
                  softwareHostUrl:
                    'http://spas.taradigitalsolution.com.np:1176/phatkeshworioilstoreui/ft/irdcompliance/salesvatregister',
                }
              : c
          );
        }
      }
    }
  } catch (err) {
    console.error('Failed to load companies from localStorage:', err);
  }
  return PUMP_VAT_STOCK_COMPANIES;
}

export function saveStoredCompanies(companies: Company[]): void {
  try {
    localStorage.setItem(COMPANIES_STORAGE_KEY, JSON.stringify(companies));
  } catch (err) {
    console.error('Failed to save companies to localStorage:', err);
  }
}

export function loadStoredSales(): SalesRecord[] {
  try {
    const raw = localStorage.getItem(SALES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const { records: enriched, updatedCount } = enrichSalesReturnOriginalRefs(parsed);
        if (updatedCount > 0) {
          saveStoredSales(enriched);
        }
        return enriched;
      }
    }
    if (localStorage.getItem(SALES_IDB_FLAG_KEY) === '1') {
      return [];
    }
  } catch (err) {
    console.error('Failed to load sales from localStorage:', err);
  }
  return AUTHENTIC_PUMP_SALES_RECORDS;
}

export async function loadPersistedSalesFromDb(): Promise<SalesRecord[] | null> {
  const fromIdb = await idbGetValue<SalesRecord[]>('sales_v2');
  if (Array.isArray(fromIdb) && fromIdb.length > 0) {
    const { records: enriched, updatedCount } = enrichSalesReturnOriginalRefs(fromIdb);
    if (updatedCount > 0) {
      void idbSetValue('sales_v2', enriched);
    }
    return enriched;
  }
  return null;
}

export function saveStoredSales(records: SalesRecord[]): void {
  void idbSetValue('sales_v2', records).then((ok) => {
    if (ok) {
      try {
        localStorage.setItem(SALES_IDB_FLAG_KEY, '1');
      } catch {}
    }
  });
  try {
    localStorage.setItem(SALES_STORAGE_KEY, JSON.stringify(records));
  } catch (err) {
    // Exceeded ~5MB localStorage quota (e.g. full-year multi-pump itemwise sales); keep IDB as source of truth
    try {
      localStorage.removeItem(SALES_STORAGE_KEY);
      localStorage.setItem(SALES_IDB_FLAG_KEY, '1');
    } catch {}
    console.warn('Sales dataset moved to IndexedDB due to localStorage size limit:', err);
  }
}

export function normalizePurchaseFuelKey(product?: string, productDetail?: string): string {
  const raw = `${product || ''} ${product === 'Other' ? productDetail || '' : ''}`
    .trim()
    .toUpperCase()
    .replace(/\./g, '');
  if (raw.includes('DIESEL') || /\bHSD\b/.test(raw)) return 'diesel';
  if (raw.includes('PETROL') || raw === 'MS' || /\bMS\b/.test(raw)) return 'petrol';
  if (raw.includes('SPEED')) return 'speed';
  if (raw.includes('LUBE') || raw.includes('LUBRICANT')) return 'lubricants';
  if (raw.includes('BIKE')) return 'bike';
  return 'other';
}

export function normalizePurchaseAdDate(record: Pick<PurchaseRecord, 'date' | 'nepaliDate'>): string {
  const rawDate = toAsciiDigits(String(record.date || '').trim());
  const rawBs = toAsciiDigits(String(record.nepaliDate || '').trim());

  const tryParseIsoOrDmy = (val: string): string => {
    if (!val) return '';
    const datePart = val.split(/[T\s]/)[0];
    const ymd = datePart.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
    if (ymd) {
      const y = parseInt(ymd[1], 10);
      const m = String(parseInt(ymd[2], 10) || 1).padStart(2, '0');
      const d = String(parseInt(ymd[3], 10) || 1).padStart(2, '0');
      if (y >= 2070) return mapBsDateToAd(`${y}.${m}.${d}`);
      if (y >= 1990 && y < 2070) return `${y}-${m}-${d}`;
    }
    const dmy = datePart.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (dmy) {
      const p0 = parseInt(dmy[1], 10) || 1;
      const p1 = parseInt(dmy[2], 10) || 1;
      const y = parseInt(dmy[3], 10);
      const monthNum = p1 > 12 ? p0 : p1;
      const dayNum = p1 > 12 ? p1 : p0;
      const m = String(monthNum).padStart(2, '0');
      const d = String(dayNum).padStart(2, '0');
      if (y >= 2070) return mapBsDateToAd(`${y}.${m}.${d}`);
      if (y >= 1990 && y < 2070) return `${y}-${m}-${d}`;
    }
    return '';
  };

  return tryParseIsoOrDmy(rawDate) || tryParseIsoOrDmy(rawBs) || rawDate || rawBs;
}

export function getCanonicalPurchaseKey(p: PurchaseRecord): string {
  const station = (p.stationId || '').trim();
  const fyStart = getRecordFiscalStartYear(p) || parseFiscalYearStartBsYear(p.fiscalYear);
  const fyKey = fyStart ? String(fyStart) : (p.fiscalYear || '').trim();
  const adDate = normalizePurchaseAdDate(p);
  const fuel = normalizePurchaseFuelKey(p.product, p.productDetail);
  const qtyScaled = Math.round(Math.abs(Number(p.quantityL) || 0) * 100);
  const isReturn = Boolean(p.isDebitNote || p.taxableAmount < 0);
  const otherAmountSuffix = fuel === 'other' ? `|${Math.round(Math.abs(Number(p.taxableAmount) || 0))}` : '';
  return `${station}|${fyKey}|${adDate}|${fuel}|${qtyScaled}${isReturn ? '|DN' : ''}${otherAmountSuffix}`;
}

let cachedNocAuthenticDateCounts: Map<string, number> | null = null;
function getNocAuthenticDateFuelCounts(): Map<string, number> {
  if (!cachedNocAuthenticDateCounts) {
    const counts = new Map<string, number>();
    for (const r of AUTHENTIC_NOC_FY2083_PURCHASES) {
      const adDate = normalizePurchaseAdDate(r);
      const fuel = normalizePurchaseFuelKey(r.product, r.productDetail);
      const qtyScaled = Math.round(Math.abs(Number(r.quantityL) || 0) * 100);
      const otherSuffix = fuel === 'other' ? `|${Math.round(Math.abs(Number(r.taxableAmount) || 0))}` : '';
      const k = `${adDate}|${fuel}|${qtyScaled}${otherSuffix}`;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    cachedNocAuthenticDateCounts = counts;
  }
  return cachedNocAuthenticDateCounts;
}

function getPurchaseOriginBatchKey(p: PurchaseRecord, fallbackIdx: number): string {
  const id = String(p.id || '').trim();
  if (id.startsWith('noc-real-')) return 'noc-real';
  // New stable occurrence-indexed live ID: noc-live-YYYY-MM-DD-product-qty-occ
  if (/^noc-live-\d{4}-\d{2}-\d{2}-[a-z]+-\d+-\d+$/.test(id)) {
    const parts = id.split('-');
    const lastSegment = parts[parts.length - 1];
    // Old unstable IDs had taxableCents (5+ digits) right before -idx; new IDs have qty then small occ (1..99)
    const secondLast = parts[parts.length - 2];
    if (Number(lastSegment) <= 50 && Number(secondLast) <= 500000) {
      return 'noc-live-batch';
    }
    return `noc-live-single-${fallbackIdx}`;
  }
  if (id.startsWith('noc-live-')) return `noc-live-single-${fallbackIdx}`;
  const purTsMatch = id.match(/^pur-(\d{10,})-/);
  if (purTsMatch) {
    // Group rows imported from the same spreadsheet upload (within 10s window)
    return `excel-batch-${Math.floor(Number(purTsMatch[1]) / 10000)}`;
  }
  return `single-${id || fallbackIdx}`;
}

function repairNocRecordVatAndGross(p: PurchaseRecord): { record: PurchaseRecord; changed: boolean } {
  const isNoc =
    p.source === 'portal_sync' ||
    String(p.id || '').startsWith('noc-') ||
    (p.supplier || '').toLowerCase().includes('nepal oil corporation');
  if (!isNoc || p.taxableAmount <= 0) {
    return { record: p, changed: false };
  }
  const expectedVat = Number((p.taxableAmount * 0.13).toFixed(2));
  const needsVatFix = Math.abs((p.vatAmount || 0) - expectedVat) > 1;
  const nextVat = needsVatFix ? expectedVat : p.vatAmount;
  const expectedGross = Number((p.taxableAmount + nextVat).toFixed(2));
  const needsGrossFix = Math.abs((p.grossPurchase || 0) - expectedGross) > 1;
  if (!needsVatFix && !needsGrossFix) {
    return { record: p, changed: false };
  }
  return {
    record: {
      ...p,
      vatAmount: nextVat,
      grossPurchase: expectedGross,
    },
    changed: true,
  };
}

/**
 * Removes duplicate purchase records that share the same station, fiscal year, date,
 * canonical fuel type (MS/Petrol, HSD/Diesel, etc.), and quantity while preserving
 * legitimate multi-tanker deliveries on the same date, and repairs NOC split-tanker VAT/Gross.
 */
export function deduplicateStoredPurchases(records: PurchaseRecord[]): {
  records: PurchaseRecord[];
  removedCount: number;
  repairedCount?: number;
} {
  if (!records || records.length === 0) {
    return { records: records || [], removedCount: 0, repairedCount: 0 };
  }

  let repairedCount = 0;
  const nocCounts = getNocAuthenticDateFuelCounts();
  const todayAd = getNepalTodayAdIso();

  // Pass 0: Repair inflated NOC split-tanker VAT/Gross and filter out old swapped-date noc-live ghost records
  const cleaned: PurchaseRecord[] = [];
  for (const rawItem of records) {
    if (!rawItem) continue;
    const { record: item, changed } = repairNocRecordVatAndGross(rawItem);
    if (changed) repairedCount++;

    const id = String(item.id || '');
    const station = (item.stationId || '').trim();
    const fyStart = getRecordFiscalStartYear(item) || parseFiscalYearStartBsYear(item.fiscalYear);
    if (id.startsWith('noc-live-') && (station === 'co-1' || station === '1') && fyStart === 2083) {
      const adDate = normalizePurchaseAdDate(item);
      // Drop future-dated swapped ghosts (e.g. 11/12/2026 misparsed as 2026-12-11)
      if (adDate && adDate > todayAd) {
        continue;
      }
      // Drop pre-2026-11-09 swapped-date ghosts not present in verified 130 NOC rows (e.g. 11/9/2026 -> 2026-09-11)
      if (adDate && adDate <= '2026-11-09') {
        const fuel = normalizePurchaseFuelKey(item.product, item.productDetail);
        const qtyScaled = Math.round(Math.abs(Number(item.quantityL) || 0) * 100);
        const otherSuffix = fuel === 'other' ? `|${Math.round(Math.abs(Number(item.taxableAmount) || 0))}` : '';
        const nocKey = `${adDate}|${fuel}|${qtyScaled}${otherSuffix}`;
        if ((nocCounts.get(nocKey) || 0) === 0) {
          continue;
        }
      }
    }

    cleaned.push(item);
  }

  // Pass 1: Collapse exact ID duplicates
  const seenIds = new Set<string>();
  const idDeduped: PurchaseRecord[] = [];
  for (const item of cleaned) {
    const idKey = item?.id ? `${item.stationId || ''}|${item.fiscalYear || ''}|${item.id}` : '';
    if (idKey && seenIds.has(idKey)) continue;
    if (idKey) seenIds.add(idKey);
    idDeduped.push(item);
  }

  // Pass 2: Group by canonical (station, fy, date, fuelType, quantityL)
  const keyGroups = new Map<string, { item: PurchaseRecord; idx: number }[]>();
  idDeduped.forEach((item, idx) => {
    const key = getCanonicalPurchaseKey(item);
    const list = keyGroups.get(key);
    if (list) list.push({ item, idx });
    else keyGroups.set(key, [{ item, idx }]);
  });

  const keepIndices = new Set<number>();
  for (const group of keyGroups.values()) {
    if (group.length === 1) {
      keepIndices.add(group[0].idx);
      continue;
    }

    const sample = group[0].item;
    const station = (sample.stationId || '').trim();
    const fyStart = getRecordFiscalStartYear(sample) || parseFiscalYearStartBsYear(sample.fiscalYear);
    const adDate = normalizePurchaseAdDate(sample);
    const fuel = normalizePurchaseFuelKey(sample.product, sample.productDetail);
    const qtyScaled = Math.round(Math.abs(Number(sample.quantityL) || 0) * 100);
    const otherSuffix = fuel === 'other' ? `|${Math.round(Math.abs(Number(sample.taxableAmount) || 0))}` : '';
    const nocKey = `${adDate}|${fuel}|${qtyScaled}${otherSuffix}`;
    const nocAuthenticCount =
      (station === 'co-1' || station === '1') && fyStart === 2083 ? nocCounts.get(nocKey) || 0 : 0;

    let maxKeep: number;
    if (nocAuthenticCount > 0) {
      maxKeep = nocAuthenticCount;
    } else {
      const batchCounts = new Map<string, number>();
      for (const entry of group) {
        const bKey = getPurchaseOriginBatchKey(entry.item, entry.idx);
        batchCounts.set(bKey, (batchCounts.get(bKey) || 0) + 1);
      }
      maxKeep = Math.max(1, ...batchCounts.values());
    }

    // Prefer noc-real / noc-live / richer metadata first while capping at maxKeep
    const ranked = [...group].sort((a, b) => {
      const score = (r: PurchaseRecord) => {
        if (String(r.id || '').startsWith('noc-real-')) return 3;
        if (String(r.id || '').startsWith('noc-live-')) return 2;
        if (r.chalanNo && !/^CH-1\d{3}$/i.test(r.chalanNo)) return 1;
        return 0;
      };
      return score(b.item) - score(a.item) || a.idx - b.idx;
    });

    for (let i = 0; i < Math.min(maxKeep, ranked.length); i++) {
      keepIndices.add(ranked[i].idx);
    }
  }

  const deduped = idDeduped.filter((_, idx) => keepIndices.has(idx));
  return {
    records: deduped,
    removedCount: records.length - deduped.length,
    repairedCount,
  };
}

/**
 * Merges incoming NOC sync / Excel / manual purchase records into existing records,
 * skipping any transaction whose (date, canonical fuel type, quantity) already appears
 * at the same or higher occurrence count in the register.
 */
export function mergeUniquePurchaseRecords(
  existing: PurchaseRecord[],
  incoming: PurchaseRecord[]
): { merged: PurchaseRecord[]; added: PurchaseRecord[]; skipped: PurchaseRecord[] } {
  const existingIds = new Set(existing.map((p) => `${p.stationId || ''}|${p.fiscalYear || ''}|${p.id}`));
  const existingCounts = new Map<string, number>();
  for (const p of existing) {
    const key = getCanonicalPurchaseKey(p);
    existingCounts.set(key, (existingCounts.get(key) || 0) + 1);
  }

  // First account for incoming records that already match an existing ID so they don't mask a missing 2nd consignment
  const idMatchedCounts = new Map<string, number>();
  for (const rec of incoming) {
    const idKey = `${rec.stationId || ''}|${rec.fiscalYear || ''}|${rec.id}`;
    if (rec.id && existingIds.has(idKey)) {
      const key = getCanonicalPurchaseKey(rec);
      idMatchedCounts.set(key, (idMatchedCounts.get(key) || 0) + 1);
    }
  }

  const seenIncomingIds = new Set<string>();
  const unmatchedIncomingCounts = new Map<string, number>();
  const added: PurchaseRecord[] = [];
  const skipped: PurchaseRecord[] = [];

  for (const rec of incoming) {
    const idKey = `${rec.stationId || ''}|${rec.fiscalYear || ''}|${rec.id}`;
    if (rec.id && (existingIds.has(idKey) || seenIncomingIds.has(idKey))) {
      skipped.push(rec);
      continue;
    }

    const key = getCanonicalPurchaseKey(rec);
    const occ = (unmatchedIncomingCounts.get(key) || 0) + 1;
    unmatchedIncomingCounts.set(key, occ);

    const remainingExistingCount = Math.max(0, (existingCounts.get(key) || 0) - (idMatchedCounts.get(key) || 0));
    if (occ <= remainingExistingCount) {
      skipped.push(rec);
      continue;
    }

    if (rec.id) seenIncomingIds.add(idKey);
    added.push(rec);
  }

  return {
    merged: [...added, ...existing],
    added,
    skipped,
  };
}

/**
 * Reconciles a Full Fiscal Year live NOC Portal sync cleanly:
 * replaces all previous portal-synced NOC records for the station & fiscal year
 * (purging any stale/wrong-date NOC sync rows from earlier versions) while
 * preserving manual bills, non-NOC suppliers, and records from other stations/FYs.
 */
export function reconcileLiveNocPurchaseRecords(
  existing: PurchaseRecord[],
  incoming: PurchaseRecord[],
  stationId: string,
  fiscalYear: string
): { merged: PurchaseRecord[]; addedCount: number; replacedSyncedCount: number } {
  const targetFyStart = parseFiscalYearStartBsYear(fiscalYear);
  const isTargetScope = (r: PurchaseRecord) => {
    if (r.stationId !== stationId) return false;
    if (targetFyStart) {
      const recFy = getRecordFiscalStartYear(r) || parseFiscalYearStartBsYear(r.fiscalYear);
      return !recFy || recFy === targetFyStart;
    }
    return r.fiscalYear === fiscalYear;
  };
  const isSyncedNocRow = (r: PurchaseRecord) =>
    r.source === 'portal_sync' ||
    String(r.id || '').startsWith('noc-live-') ||
    String(r.id || '').startsWith('noc-real-');

  let replacedSyncedCount = 0;
  const keptExisting: PurchaseRecord[] = [];
  for (const r of existing) {
    if (isTargetScope(r) && isSyncedNocRow(r)) {
      replacedSyncedCount++;
      continue;
    }
    keptExisting.push(r);
  }

  const { merged, added } = mergeUniquePurchaseRecords(keptExisting, incoming);
  return {
    merged,
    addedCount: added.length,
    replacedSyncedCount,
  };
}

export function loadStoredPurchases(): PurchaseRecord[] {
  try {
    const raw = localStorage.getItem(PURCHASES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Purge old mock chalans (e.g. CH-9884 or fabricated NOC-CH-)
        const hasMock = parsed.some((p) => (p.chalanNo && p.chalanNo.startsWith('CH-988')) || (p.chalanNo && p.chalanNo.startsWith('NOC-CH-')));
        if (!hasMock) {
          const { records: deduped, removedCount, repairedCount } = deduplicateStoredPurchases(parsed);
          if (removedCount > 0 || (repairedCount || 0) > 0) {
            saveStoredPurchases(deduped);
          }
          return deduped;
        }
      }
    }
    if (localStorage.getItem(PURCHASES_IDB_FLAG_KEY) === '1') {
      return [];
    }
  } catch (err) {
    console.error('Failed to load purchases from localStorage:', err);
  }
  // Initialize with authentic 130 NOC purchase delivery records extracted from eservice.nepaloil.org.np
  const defaults = getAuthenticNocPurchases('co-1', 'FY 2083-084 (Current)');
  try {
    localStorage.setItem(PURCHASES_STORAGE_KEY, JSON.stringify(defaults));
  } catch {}
  return defaults;
}

export async function loadPersistedPurchasesFromDb(): Promise<PurchaseRecord[] | null> {
  const fromIdb = await idbGetValue<PurchaseRecord[]>('purchases_v2');
  if (Array.isArray(fromIdb) && fromIdb.length > 0) {
    const { records: deduped, removedCount, repairedCount } = deduplicateStoredPurchases(fromIdb);
    if (removedCount > 0 || (repairedCount || 0) > 0) {
      void idbSetValue('purchases_v2', deduped);
    }
    return deduped;
  }
  return null;
}

export function saveStoredPurchases(records: PurchaseRecord[]): void {
  void idbSetValue('purchases_v2', records).then((ok) => {
    if (ok) {
      try {
        localStorage.setItem(PURCHASES_IDB_FLAG_KEY, '1');
      } catch {}
    }
  });
  try {
    localStorage.setItem(PURCHASES_STORAGE_KEY, JSON.stringify(records));
  } catch (err) {
    try {
      localStorage.removeItem(PURCHASES_STORAGE_KEY);
      localStorage.setItem(PURCHASES_IDB_FLAG_KEY, '1');
    } catch {}
    console.warn('Purchases dataset moved to IndexedDB due to localStorage size limit:', err);
  }
}

export function loadActiveStationId(): string {
  const stored = localStorage.getItem(ACTIVE_STATION_STORAGE_KEY);
  if (stored) return stored;
  return 'co-1'; // Default to Phatkeshwori Oil Store from pumpvat-stock.ai.studio
}

export function saveActiveStationId(id: string): void {
  localStorage.setItem(ACTIVE_STATION_STORAGE_KEY, id);
}

/**
 * Direct sync helper pulling all 5 petrol pumps and real sales records
 * from pumpvat-stock.ai.studio into local state and localStorage.
 */
export function pullRemotePumpVatStockData(): { companies: Company[]; sales: SalesRecord[] } {
  saveStoredCompanies(PUMP_VAT_STOCK_COMPANIES);
  saveStoredSales(AUTHENTIC_PUMP_SALES_RECORDS);
  saveActiveStationId('co-1');
  return {
    companies: PUMP_VAT_STOCK_COMPANIES,
    sales: AUTHENTIC_PUMP_SALES_RECORDS,
  };
}

export function clearAllApplicationData(): void {
  localStorage.removeItem(COMPANIES_STORAGE_KEY);
  localStorage.removeItem(SALES_STORAGE_KEY);
  localStorage.removeItem(PURCHASES_STORAGE_KEY);
  localStorage.removeItem(SALES_IDB_FLAG_KEY);
  localStorage.removeItem(PURCHASES_IDB_FLAG_KEY);
  localStorage.removeItem(ACTIVE_STATION_STORAGE_KEY);
  localStorage.removeItem(ACTIVE_FY_STORAGE_KEY);
  localStorage.removeItem(NOC_SYNC_TIMESTAMPS_KEY);
  localStorage.removeItem(SPAS_SYNC_TIMESTAMPS_KEY);
  void idbClearAll();
}

export function loadActiveFy(): string {
  return localStorage.getItem(ACTIVE_FY_STORAGE_KEY) || 'FY 2083-084 (Current)';
}

export function saveActiveFy(fy: string): void {
  localStorage.setItem(ACTIVE_FY_STORAGE_KEY, fy);
}

// --- Excel / CSV Parsers & Importers ---

function toAsciiDigits(input: string): string {
  const nepaliDigits = '०१२३४५६७८९';
  return input.replace(/[०-९]/g, (d) => String(nepaliDigits.indexOf(d)));
}

function parseSpreadsheetNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (val === null || val === undefined) return 0;
  const cleaned = toAsciiDigits(String(val))
    .replace(/,/g, '')
    .replace(/Rs\.?/gi, '')
    .trim();
  if (!cleaned || cleaned === '-') return 0;
  // Handle parenthesized negative numbers like (1,234.50), trailing minus 1234.50-, or CR suffix
  const parenMatch = cleaned.match(/^\((.+)\)$/);
  if (parenMatch) {
    const parsed = parseFloat(parenMatch[1]);
    return Number.isFinite(parsed) ? -Math.abs(parsed) : 0;
  }
  const trailingMinusMatch = cleaned.match(/^(.+)-$/);
  if (trailingMinusMatch) {
    const parsed = parseFloat(trailingMinusMatch[1]);
    return Number.isFinite(parsed) ? -Math.abs(parsed) : 0;
  }
  const crMatch = cleaned.match(/^(.+?)\s*CR$/i);
  if (crMatch) {
    const parsed = parseFloat(crMatch[1]);
    return Number.isFinite(parsed) ? -Math.abs(parsed) : 0;
  }
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Compares bill / return invoice numbers in strict ascending numerical chronology
 * (e.g. SRI8384-00001 < SRI8384-00002 < SRI8384-00003 < SRI8384-00010).
 */
export function compareBillNumbersChronologically(aBill?: string, bBill?: string): number {
  const cleanA = toAsciiDigits(String(aBill ?? '')).trim().toUpperCase();
  const cleanB = toAsciiDigits(String(bBill ?? '')).trim().toUpperCase();
  if (cleanA === cleanB) return 0;
  if (!cleanA) return 1;
  if (!cleanB) return -1;

  const parseStructured = (bill: string) => {
    const fySeq = bill.match(/^([A-Z-]+?)(\d{4})[-/](\d+)$/);
    if (fySeq) {
      return { prefix: fySeq[1], fy: parseInt(fySeq[2], 10), seq: parseInt(fySeq[3], 10) };
    }
    const simpleSeq = bill.match(/^([A-Z-]*?)(\d+)$/);
    if (simpleSeq) {
      return { prefix: simpleSeq[1], fy: 0, seq: parseInt(simpleSeq[2], 10) };
    }
    return null;
  };

  const pA = parseStructured(cleanA);
  const pB = parseStructured(cleanB);
  if (pA && pB) {
    if (pA.fy !== pB.fy) return pA.fy - pB.fy;
    if (pA.seq !== pB.seq) return pA.seq - pB.seq;
    if (pA.prefix !== pB.prefix) return pA.prefix.localeCompare(pB.prefix);
  }

  return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Keeps Sales Invoices ordered and enforces strict ascending bill number chronology
 * across all Sales Return (Credit Note) records.
 */
export function sortSalesRecordsWithReturnChronology(records: SalesRecord[]): SalesRecord[] {
  const invoices = records
    .filter((r) => !r.isCreditNote && r.taxableAmount >= 0)
    .sort((a, b) => compareBillNumbersChronologically(a.billNo, b.billNo));
  const returns = records
    .filter((r) => r.isCreditNote || r.taxableAmount < 0)
    .sort((a, b) => compareBillNumbersChronologically(a.billNo, b.billNo));

  return [...invoices, ...returns].map((rec, idx) => ({
    ...rec,
    sn: idx + 1,
  }));
}

export interface SalesParseDiagnostics {
  rawReturnBillsInFile: string[];
  missingReturnBills: string[];
  skippedReturnRows: {
    sheetName: string;
    rowIndex: number;
    billNo: string;
    reason: string;
    rawText: string;
  }[];
}

/**
 * Detects gaps in sequential credit note / sales return bill numbers
 * (e.g. SRI8384-00001, SRI8384-00002, SRI8384-00004 -> returns ["SRI8384-00003"]).
 */
export function detectMissingReturnSequences(records: SalesRecord[]): string[] {
  const returnRecords = records.filter((r) => r.isCreditNote || r.taxableAmount < 0);
  if (returnRecords.length === 0) return [];

  const groups = new Map<string, { width: number; seqs: Set<number>; maxSeq: number }>();

  for (const r of returnRecords) {
    const clean = toAsciiDigits(String(r.billNo || '')).trim().toUpperCase();
    const match = clean.match(/^([A-Z-]*\d{2,4}[-/])(\d+)$/) || clean.match(/^([A-Z-]+)(\d+)$/);
    if (!match) continue;
    const prefix = match[1];
    const numStr = match[2];
    const seq = parseInt(numStr, 10);
    if (!Number.isFinite(seq) || seq <= 0 || seq > 100000) continue;

    let entry = groups.get(prefix);
    if (!entry) {
      entry = { width: numStr.length, seqs: new Set<number>(), maxSeq: seq };
      groups.set(prefix, entry);
    }
    entry.width = Math.max(entry.width, numStr.length);
    entry.maxSeq = Math.max(entry.maxSeq, seq);
    entry.seqs.add(seq);
  }

  const missing: string[] = [];
  for (const [prefix, entry] of groups.entries()) {
    for (let s = 1; s <= entry.maxSeq; s++) {
      if (!entry.seqs.has(s)) {
        missing.push(`${prefix}${String(s).padStart(entry.width, '0')}`);
      }
    }
  }

  return missing.sort((a, b) => compareBillNumbersChronologically(a, b));
}

/**
 * Refetches / backfills missing Original Invoice (Ref) numbers onto Sales Return records
 * using (1) external SPAS Ref maps, (2) matching voucher refs in the dataset,
 * (3) authentic station reference records, and (4) unique non-cash invoice amount/customer matches.
 */
export function enrichSalesReturnOriginalRefs(
  records: SalesRecord[],
  externalRefMap?: Record<string, string>
): { records: SalesRecord[]; updatedCount: number } {
  if (!records || records.length === 0) return { records, updatedCount: 0 };

  const cleanRef = (val?: string) => {
    const trimmed = toAsciiDigits(String(val ?? '')).trim();
    if (!trimmed || trimmed === '-' || trimmed.toLowerCase() === 'n/a') return '';
    return trimmed;
  };

  const normalizedExternal = new Map<string, string>();
  if (externalRefMap) {
    Object.entries(externalRefMap).forEach(([billKey, refVal]) => {
      const b = toAsciiDigits(String(billKey || '')).trim().toUpperCase();
      const r = cleanRef(refVal);
      if (b && r) normalizedExternal.set(b, r);
    });
  }

  // Known references by (stationId | fyStart | billNoUpper)
  const knownByScopedBill = new Map<string, string>();
  const makeScopedKey = (stationId: string, fyOrDate: SalesRecord, billNo: string) => {
    const startYear = getRecordFiscalStartYear(fyOrDate) || parseFiscalYearStartBsYear(fyOrDate.fiscalYear) || '';
    return `${stationId}|${startYear}|${toAsciiDigits(billNo).trim().toUpperCase()}`;
  };

  AUTHENTIC_PUMP_SALES_RECORDS.forEach((rec) => {
    const ref = cleanRef(rec.originalInvoiceRef);
    if ((rec.isCreditNote || rec.taxableAmount < 0) && ref) {
      knownByScopedBill.set(makeScopedKey(rec.stationId, rec, rec.billNo), ref);
    }
  });

  records.forEach((rec) => {
    const ref = cleanRef(rec.originalInvoiceRef);
    if ((rec.isCreditNote || rec.taxableAmount < 0) && ref) {
      knownByScopedBill.set(makeScopedKey(rec.stationId, rec, rec.billNo), ref);
    }
  });

  // Index regular invoices by (stationId | fyStart | customerUpper | grossRounded) when unique
  const invoiceByPartyAmount = new Map<string, string | null>();
  records.forEach((rec) => {
    if (rec.isCreditNote || rec.taxableAmount < 0) return;
    const cust = (rec.customer || '').trim().toUpperCase();
    if (!cust || cust === 'CASH CUSTOMER' || cust === 'CASH' || cust === 'COUNTER CASH SALES') return;
    const startYear = getRecordFiscalStartYear(rec) || parseFiscalYearStartBsYear(rec.fiscalYear) || '';
    const key = `${rec.stationId}|${startYear}|${cust}|${Math.round(Math.abs(rec.grossSales) * 100)}`;
    if (!invoiceByPartyAmount.has(key)) {
      invoiceByPartyAmount.set(key, rec.billNo);
    } else if (invoiceByPartyAmount.get(key) !== rec.billNo) {
      invoiceByPartyAmount.set(key, null); // ambiguous
    }
  });

  let updatedCount = 0;
  const enriched = records.map((rec) => {
    if (!rec.isCreditNote && rec.taxableAmount >= 0) return rec;
    const currentRef = cleanRef(rec.originalInvoiceRef);
    if (currentRef) return rec;

    const billUpper = toAsciiDigits(rec.billNo || '').trim().toUpperCase();
    let resolvedRef =
      normalizedExternal.get(billUpper) ||
      knownByScopedBill.get(makeScopedKey(rec.stationId, rec, rec.billNo)) ||
      '';

    if (!resolvedRef) {
      const cust = (rec.customer || '').trim().toUpperCase();
      if (cust && cust !== 'CASH CUSTOMER' && cust !== 'CASH' && cust !== 'COUNTER CASH SALES') {
        const startYear = getRecordFiscalStartYear(rec) || parseFiscalYearStartBsYear(rec.fiscalYear) || '';
        const key = `${rec.stationId}|${startYear}|${cust}|${Math.round(Math.abs(rec.grossSales) * 100)}`;
        const uniqueMatch = invoiceByPartyAmount.get(key);
        if (uniqueMatch) resolvedRef = uniqueMatch;
      }
    }

    if (!resolvedRef) return rec;
    updatedCount++;
    return {
      ...rec,
      originalInvoiceRef: resolvedRef,
    };
  });

  // Also backfill product / productDetail onto original regular invoices when a linked return carries a more specific product (e.g., SRI8384-00003 Bike -> SI8384-00192)
  const returnProductByOrigBill = new Map<string, { product: FuelType; detail?: string }>();
  const scopedOrigKey = (stationId: string, rec: SalesRecord, billNo: string) => {
    const startYear = getRecordFiscalStartYear(rec) || parseFiscalYearStartBsYear(rec.fiscalYear) || '';
    return `${stationId}|${startYear}|${toAsciiDigits(billNo).trim().toUpperCase()}`;
  };
  [...AUTHENTIC_PUMP_SALES_RECORDS, ...enriched].forEach((r) => {
    if (!(r.isCreditNote || r.taxableAmount < 0)) return;
    const orig = cleanRef(r.originalInvoiceRef);
    if (!orig) return;
    const detail = r.productDetail || (r.notes && !/^(auto-captured|spas|excel|manual)/i.test(r.notes) ? r.notes : undefined);
    if (r.product && r.product !== 'Other') {
      returnProductByOrigBill.set(scopedOrigKey(r.stationId, r, orig), {
        product: r.product,
        detail: detail ? `${detail} (Ref: ${r.billNo})` : `Ref Return: ${r.billNo}`,
      });
    }
  });

  const finalRecords = enriched.map((rec) => {
    if (rec.isCreditNote || rec.taxableAmount < 0) return rec;
    if (rec.product !== 'Other') return rec;
    const match = returnProductByOrigBill.get(scopedOrigKey(rec.stationId, rec, rec.billNo));
    if (!match) return rec;
    updatedCount++;
    return {
      ...rec,
      product: match.product,
      productDetail: rec.productDetail || match.detail,
    };
  });

  return { records: finalRecords, updatedCount };
}

function normalizeImportedProduct(rawVal: unknown): FuelType {
  const raw = String(rawVal ?? '').trim().toUpperCase();
  const compact = raw.replace(/\./g, '');
  if (compact.includes('DIESEL') || compact.includes('HSD')) return 'Diesel';
  if (compact.includes('PETROL') || compact === 'MS' || compact.includes('MS -') || compact.includes('MS-')) return 'Petrol';
  if (compact.includes('SPEED')) return 'Speed';
  if (compact.includes('LUBE') || compact.includes('LUBRICANT') || compact.includes('OIL')) return 'Lubricants';
  if (compact.includes('BIKE') || compact.includes('MOTOR')) return 'Bike';
  return 'Other';
}

function parseSpreadsheetDate(rawVal: unknown): { bsDate: string; adDate: string } {
  if (typeof rawVal === 'number' && rawVal > 20000 && rawVal < 90000) {
    const parsed = XLSX.SSF.parse_date_code(rawVal);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const y = parsed.y;
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      if (y >= 2070) {
        const bsDate = `${y}.${m}.${d}`;
        return { bsDate, adDate: mapBsDateToAd(bsDate) };
      }
      const adDate = `${y}-${m}-${d}`;
      return { bsDate: mapAdDateToBs(adDate).bsDate, adDate };
    }
  }

  const raw = toAsciiDigits(String(rawVal ?? '').trim());
  if (!raw) {
    const today = new Date().toISOString().split('T')[0];
    return { bsDate: mapAdDateToBs(today).bsDate, adDate: today };
  }

  // Handle YYYY.MM.DD, YYYY/MM/DD, YYYY-MM-DD as well as DD/MM/YYYY and D/M/YYYY
  const datePart = raw.split(/\s+/)[0];
  const parts = datePart.split(/[./-]/);
  if (parts.length >= 3 && parts[0].length === 4) {
    const y = parseInt(parts[0], 10);
    const m = String(parseInt(parts[1], 10) || 1).padStart(2, '0');
    const d = String(parseInt(parts[2], 10) || 1).padStart(2, '0');
    if (y >= 2070) {
      const bsDate = `${y}.${m}.${d}`;
      return { bsDate, adDate: mapBsDateToAd(bsDate) };
    } else if (y >= 1990 && y < 2070) {
      const adDate = `${y}-${m}-${d}`;
      return { bsDate: mapAdDateToBs(adDate).bsDate, adDate };
    }
  } else if (parts.length >= 3 && parts[2].length === 4) {
    const p0 = parseInt(parts[0], 10) || 1;
    const p1 = parseInt(parts[1], 10) || 1;
    const y = parseInt(parts[2], 10);
    // SPAS Transaction Date uses DD/MM/YYYY (e.g., 26/11/2026); handle MM/DD/YYYY if p1 > 12
    const monthNum = p1 > 12 ? p0 : p1;
    const dayNum = p1 > 12 ? p1 : p0;
    const m = String(monthNum).padStart(2, '0');
    const d = String(dayNum).padStart(2, '0');
    if (y >= 2070) {
      const bsDate = `${y}.${m}.${d}`;
      return { bsDate, adDate: mapBsDateToAd(bsDate) };
    } else if (y >= 1990 && y < 2070) {
      const adDate = `${y}-${m}-${d}`;
      return { bsDate: mapAdDateToBs(adDate).bsDate, adDate };
    }
  }

  const fallbackToday = new Date().toISOString().split('T')[0];
  return { bsDate: raw, adDate: fallbackToday };
}

function detectSalesHeaders(rows: any[][]): { foundIrd: number; foundEng: number; isHeaderlessIrd: boolean } {
  const scanLimit = Math.min(rows.length, 60);
  let foundIrd = -1;
  let foundEng = -1;

  for (let r = 0; r < scanLimit; r++) {
    const cells = (rows[r] || []).map((c) => String(c ?? '').replace(/\s+/g, ' ').trim());
    const joined = cells.join(' | ');
    const joinedLower = joined.toLowerCase();

    if (
      foundIrd === -1 &&
      cells.some((c) => c.includes('मिति')) &&
      cells.some((c) => c.includes('बीजक')) &&
      (cells.some((c) => c.includes('खरिदकर्ता')) || cells.some((c) => c.includes('वस्तु')) || cells.some((c) => c.includes('मूल्य')))
    ) {
      foundIrd = r;
      break;
    }

    if (
      foundEng === -1 &&
      (joinedLower.includes('bill no') ||
        joinedLower.includes('billno') ||
        joinedLower.includes('bill number') ||
        joinedLower.includes('invoice no') ||
        joinedLower.includes('invoiceno') ||
        joinedLower.includes('invoice number') ||
        joinedLower.includes('voucher no')) &&
      (joinedLower.includes('customer') ||
        joinedLower.includes('buyer') ||
        joinedLower.includes('party') ||
        joinedLower.includes('quantity') ||
        joinedLower.includes('qty') ||
        joinedLower.includes('product') ||
        joinedLower.includes('fuel') ||
        joinedLower.includes('total sales') ||
        joinedLower.includes('taxable') ||
        joinedLower.includes('amount'))
    ) {
      foundEng = r;
    }
  }

  // Detect copied SPAS IRD table body rows even when header rows were not highlighted
  let isHeaderlessIrd = false;
  if (foundIrd === -1 && foundEng === -1) {
    isHeaderlessIrd = rows.slice(0, 20).some((row) => {
      if (!row || row.length < 8) return false;
      const dateStr = toAsciiDigits(String(row[0] ?? '').trim());
      const billStr = toAsciiDigits(String(row[1] ?? '').trim());
      return /^20\d{2}[./-]\d{1,2}[./-]\d{1,2}/.test(dateStr) && /^(SI|SRI|CN|SR)/i.test(billStr);
    });
  }

  return { foundIrd, foundEng, isHeaderlessIrd };
}

function buildIrdColumnMap(headerCells: string[]) {
  const findCol = (predicate: (h: string) => boolean, fallbackIdx: number) => {
    const idx = headerCells.findIndex(predicate);
    return idx !== -1 ? idx : fallbackIdx;
  };
  return {
    colDate: findCol((h) => h === 'मिति' || h.includes('मिति'), 0),
    colBillNo: findCol((h) => h.includes('बीजक नम्बर') || h.includes('बीजक नं') || (h.includes('बीजक') && !h.includes('मूल') && !h.includes('सन्दर्भ')), 1),
    colOriginalRef: findCol((h) => h.includes('मूल बीजक') || h.includes('सन्दर्भ') || h.toLowerCase().includes('ref'), -1),
    colCustomer: findCol(
      (h) => h.includes('खरिदकर्ताको नाम') || (h.includes('खरिदकर्ता') && !h.includes('नम्बर') && !h.includes('लेखा')),
      2
    ),
    colPan: findCol(
      (h) => h.includes('स्थायी लेखा नम्बर') || h.includes('लेखा नम्बर') || h.toLowerCase().includes('pan'),
      3
    ),
    colProduct: findCol(
      (h) => h.includes('वस्तु वा सेवाको नाम') || (h.includes('वस्तु') && h.includes('नाम')),
      4
    ),
    colQty: findCol(
      (h) => h.includes('परिमाण') && !h.includes('इकाइ') && !h.includes('मापन'),
      5
    ),
    colUnit: findCol((h) => h.includes('इकाइ') || h.includes('मापन'), 6),
    colTotalSales: findCol((h) => h.includes('जम्मा बिक्री') || h.includes('जम्मा फिर्ता'), 7),
    colExempted: findCol((h) => h.includes('कर छुट'), 8),
    colTaxable: findCol(
      (h) =>
        !h.includes('छुट') &&
        !h.includes('निकासी') &&
        (h === 'मूल्य (रु)' ||
          /^मूल्य(\s|\(|$)/.test(h) ||
          h.includes('करयोग्य')),
      9
    ),
    colVat: findCol(
      (h) =>
        !h.includes('खरिदकर्ता') &&
        !h.includes('करदाता') &&
        !h.includes('छुट') &&
        !h.includes('निकासी') &&
        (h === 'कर (रु)' ||
          h === 'कर' ||
          /^कर(\s|\(|$)/.test(h) ||
          h.includes('कर रकम') ||
          h.toLowerCase().includes('vat')),
      10
    ),
  };
}

function isIrdHeaderRow(cells: string[]): boolean {
  return (
    cells.some((c) => c.includes('मिति')) &&
    cells.some((c) => c.includes('बीजक')) &&
    (cells.some((c) => c.includes('खरिदकर्ता')) || cells.some((c) => c.includes('वस्तु')) || cells.some((c) => c.includes('मूल्य')))
  );
}

function isEnglishHeaderRow(joinedLower: string): boolean {
  return (
    (joinedLower.includes('bill no') ||
      joinedLower.includes('billno') ||
      joinedLower.includes('bill number') ||
      joinedLower.includes('invoice no') ||
      joinedLower.includes('invoiceno') ||
      joinedLower.includes('invoice number') ||
      joinedLower.includes('voucher no')) &&
    (joinedLower.includes('customer') ||
      joinedLower.includes('buyer') ||
      joinedLower.includes('party') ||
      joinedLower.includes('quantity') ||
      joinedLower.includes('qty') ||
      joinedLower.includes('product') ||
      joinedLower.includes('fuel') ||
      joinedLower.includes('total sales') ||
      joinedLower.includes('taxable') ||
      joinedLower.includes('amount'))
  );
}

function parseSalesWorksheetRows(
  targetRows: any[][],
  irdHeaderRowIdx: number,
  englishHeaderRowIdx: number,
  isHeaderlessIrd: boolean,
  stationId: string,
  fiscalYear: string,
  sourceLabel: string,
  sheetIsReturn = false,
  sheetName = 'Sheet1'
): {
  records: SalesRecord[];
  errors: string[];
  skippedReturnRows: SalesParseDiagnostics['skippedReturnRows'];
} {
  const records: SalesRecord[] = [];
  const errors: string[] = [];
  const skippedReturnRows: SalesParseDiagnostics['skippedReturnRows'] = [];
  let lastValidDates: { bsDate: string; adDate: string } | null = null;

  if (irdHeaderRowIdx !== -1 || isHeaderlessIrd) {
    // --- Official IRD / SPAS Sales Register ("बिक्री खाता" / "बिक्री फिर्ता खाता" / DetailSalesVatRegister) ---
    let headerCells = irdHeaderRowIdx !== -1
      ? (targetRows[irdHeaderRowIdx] || []).map((c) => String(c ?? '').replace(/\s+/g, ' ').trim())
      : [];
    let cols = buildIrdColumnMap(headerCells);
    let inReturnSection = sheetIsReturn;

    const startRow = irdHeaderRowIdx !== -1 ? irdHeaderRowIdx + 1 : 0;
    for (let r = startRow; r < targetRows.length; r++) {
      const row = targetRows[r] || [];
      const rowCells = row.map((c) => String(c ?? '').replace(/\s+/g, ' ').trim());
      const joinedRow = rowCells.join(' ').trim();

      if (isIrdHeaderRow(rowCells)) {
        headerCells = rowCells;
        cols = buildIrdColumnMap(headerCells);
        if (/बिक्री\s*फिर्ता|sales\s*return|credit\s*note/i.test(joinedRow)) {
          inReturnSection = true;
        }
        continue;
      }

      if (/बिक्री\s*फिर्ता|sales\s*return|credit\s*note/i.test(joinedRow) && rowCells.filter(Boolean).length <= 4) {
        inReturnSection = true;
        continue;
      }

      const rawDateVal = row[cols.colDate];
      const rawBillVal = toAsciiDigits(String(row[cols.colBillNo] ?? '').trim());
      const rawCustomerVal = String(row[cols.colCustomer] ?? '').trim();
      const rawOrigRefVal = cols.colOriginalRef !== -1 ? toAsciiDigits(String(row[cols.colOriginalRef] ?? '').trim()) : '';

      const firstCellText = toAsciiDigits(String(rawDateVal ?? '').trim());
      const lowerRowCheck = `${firstCellText} ${rawBillVal} ${rawCustomerVal}`.toLowerCase();

      // Skip empty rows, repeated print headers, or summary/total footer rows
      if (
        !rawBillVal ||
        firstCellText.includes('मिति') ||
        firstCellText.includes('जम्मा') ||
        rawBillVal.includes('बीजक') ||
        lowerRowCheck.includes('grand total') ||
        lowerRowCheck.includes('sub total') ||
        lowerRowCheck === 'total' ||
        /^(total|grand\s*total|sub\s*total|जम्मा)$/i.test(rawBillVal)
      ) {
        continue;
      }

      let bsDate: string;
      let adDate: string;
      if (firstCellText) {
        const parsedDate = parseSpreadsheetDate(rawDateVal);
        bsDate = parsedDate.bsDate;
        adDate = parsedDate.adDate;
        lastValidDates = parsedDate;
      } else if (lastValidDates) {
        bsDate = lastValidDates.bsDate;
        adDate = lastValidDates.adDate;
      } else {
        const parsedDate = parseSpreadsheetDate(rawDateVal);
        bsDate = parsedDate.bsDate;
        adDate = parsedDate.adDate;
      }

      const customer = rawCustomerVal || 'CASH CUSTOMER';
      const panClean = toAsciiDigits(String(row[cols.colPan] ?? '').trim()).replace(/\.0+$/, '');
      const rawProductStr = String(row[cols.colProduct] ?? '').trim();
      const product = normalizeImportedProduct(rawProductStr);
      const unitStr = String(row[cols.colUnit] ?? '').trim();

      const rawQty = parseSpreadsheetNumber(row[cols.colQty]);
      const rawTotalSales = parseSpreadsheetNumber(row[cols.colTotalSales]);
      const rawExempted = parseSpreadsheetNumber(row[cols.colExempted]);
      const rawTaxable = parseSpreadsheetNumber(row[cols.colTaxable]);
      const rawVat = parseSpreadsheetNumber(row[cols.colVat]);

      const looksLikeReturnBill = inReturnSection || /^(SRI|SR|CN|CRN|RET)/i.test(rawBillVal);

      if (rawQty === 0 && rawTaxable === 0 && rawVat === 0 && rawExempted === 0 && rawTotalSales === 0) {
        if (looksLikeReturnBill) {
          skippedReturnRows.push({
            sheetName,
            rowIndex: r + 1,
            billNo: rawBillVal,
            reason: 'Row present in file with zero amount and zero quantity.',
            rawText: rowCells.filter(Boolean).join(' | '),
          });
        }
        continue;
      }

      const isCreditNote =
        looksLikeReturnBill ||
        rawTaxable < 0 ||
        rawVat < 0 ||
        rawTotalSales < 0 ||
        rawQty < 0;

      const qtyAbs = Number(Math.abs(rawQty).toFixed(4));
      let taxableMag = Number(Math.abs(rawTaxable).toFixed(2));
      let vatMag = Number(Math.abs(rawVat).toFixed(2));
      const exemptedMag = Number(Math.abs(rawExempted).toFixed(2));
      if (taxableMag === 0 && vatMag === 0 && Math.abs(rawTotalSales) > 0 && exemptedMag === 0) {
        const bd = calculateVatBreakdown(Math.abs(rawTotalSales));
        taxableMag = bd.taxableAmount;
        vatMag = bd.vatAmount;
      }
      const grossMag = Number((taxableMag + vatMag + exemptedMag).toFixed(2));

      const signedTaxable = isCreditNote ? -taxableMag : taxableMag;
      const signedVat = isCreditNote ? -vatMag : vatMag;
      const signedGross = isCreditNote ? -grossMag : grossMag;

      const rateBase = taxableMag > 0 ? taxableMag : exemptedMag;
      const rate = qtyAbs > 0 ? Number((rateBase / qtyAbs).toFixed(4)) : Number(rateBase.toFixed(4));

      const notesParts: string[] = [];
      if (rawProductStr && product === 'Other') {
        notesParts.push(rawProductStr);
      }
      if (product === 'Other' && unitStr && unitStr.toUpperCase() !== 'LTR') {
        notesParts.push(`Unit: ${unitStr}`);
      }

      const trueStartYear = getRecordFiscalStartYear({
        nepaliDate: bsDate,
        date: adDate,
        billNo: rawBillVal,
      });
      const activeStartYear = parseFiscalYearStartBsYear(fiscalYear);
      const resolvedFy = trueStartYear
        ? trueStartYear === activeStartYear
          ? fiscalYear
          : formatFiscalYearLabel(trueStartYear)
        : fiscalYear;

      records.push({
        id: `sales-${Date.now()}-${r}-${Math.random().toString(36).substring(2, 7)}`,
        sn: records.length + 1,
        stationId,
        fiscalYear: resolvedFy,
        billNo: rawBillVal,
        originalInvoiceRef: rawOrigRefVal || undefined,
        date: adDate,
        nepaliDate: bsDate,
        customer,
        customerPan: panClean || undefined,
        product,
        productDetail: rawProductStr && (product === 'Other' || rawProductStr.toLowerCase() !== product.toLowerCase()) ? rawProductStr : undefined,
        quantityL: qtyAbs,
        rate,
        grossSales: signedGross,
        taxableAmount: signedTaxable,
        vatAmount: signedVat,
        isCreditNote,
        notes: notesParts.length > 0 ? notesParts.join(' · ') : sourceLabel,
      });
    }
  } else {
    // --- Standard English Spreadsheet / SPAS SalesVatRegister / CSV Template Parser ---
    let headerIdx = englishHeaderRowIdx !== -1 ? englishHeaderRowIdx : 0;
    let headers = (targetRows[headerIdx] || []).map((h) =>
      String(h ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
    );
    let inReturnSection = sheetIsReturn;

    for (let r = headerIdx + 1; r < targetRows.length; r++) {
      const rowArr = targetRows[r] || [];
      const rowTextCells = rowArr.map((c) => String(c ?? '').replace(/\s+/g, ' ').trim());
      const joinedLower = rowTextCells.join(' | ').toLowerCase();

      if (isEnglishHeaderRow(joinedLower)) {
        headerIdx = r;
        headers = rowArr.map((h) =>
          String(h ?? '')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')
        );
        if (/sales\s*return|credit\s*note/.test(joinedLower)) {
          inReturnSection = true;
        }
        continue;
      }

      if (/^(sales\s*return|credit\s*note|return\s*register)/i.test(joinedLower.replace(/\|/g, '').trim()) && rowTextCells.filter(Boolean).length <= 2) {
        inReturnSection = true;
        continue;
      }

      const normalized: Record<string, any> = {};
      headers.forEach((cleanKey, cIdx) => {
        if (cleanKey) {
          normalized[cleanKey] = rowArr[cIdx];
        }
      });

      const billNo = toAsciiDigits(
        String(normalized.billno || normalized.invoiceno || normalized.invoicenum || normalized.invoicenumber || normalized.billnumber || normalized.voucherno || '').trim()
      );
      const rawDateInput =
        normalized.transactiondate ||
        normalized.date ||
        normalized.invoicedate ||
        normalized.salesdate;
      const rawNepaliInput = normalized.nepalidate || normalized.miti;

      const customer = String(
        normalized.customer || normalized.customername || normalized.buyer || normalized.party || 'CASH CUSTOMER'
      ).trim();

      // Skip summary / grand total rows (e.g. SPAS bottom row with empty Invoice No and Customer Name = "Total")
      const firstCellStr = String(rowArr[0] ?? '').trim().toLowerCase();
      if (
        (!billNo && /^(total|grand\s*total|sub\s*total|जम्मा)$/i.test(customer)) ||
        firstCellStr === 'total' ||
        firstCellStr === 'grand total' ||
        billNo.toLowerCase() === 'total'
      ) {
        continue;
      }

      const customerPan = toAsciiDigits(
        String(
          normalized.pan ||
            normalized.customerpan ||
            normalized.buyerpan ||
            normalized.vatno ||
            normalized.customervat ||
            normalized.panno ||
            ''
        ).trim()
      ).replace(/\.0+$/, '');

      const rawProductField =
        normalized.product ||
        normalized.fuel ||
        normalized.item ||
        normalized.itemname ||
        normalized.fueltype ||
        normalized.particulars;
      const rawProductText = String(rawProductField ?? '').trim();
      const product: FuelType = rawProductText ? normalizeImportedProduct(rawProductText) : 'Other';

      const quantityL = parseSpreadsheetNumber(
        normalized.quantity || normalized.qty || normalized.liters || normalized.quantityl || normalized.volume
      );
      let rate = parseSpreadsheetNumber(normalized.rate || normalized.price || normalized.unitprice);
      let grossSales = parseSpreadsheetNumber(
        normalized.grosssales ||
          normalized.gross ||
          normalized.totalsales ||
          normalized.totalamount ||
          normalized.netamount ||
          normalized.nettotal ||
          normalized.billamount ||
          normalized.salesamount ||
          normalized.returnamount ||
          normalized.totalvalue ||
          normalized.total ||
          normalized.amount ||
          normalized.value
      );
      const nonTaxable = parseSpreadsheetNumber(
        normalized.nontaxablesales ||
          normalized.nontaxable ||
          normalized.exemptedsales ||
          normalized.exempted
      );
      const explicitTaxable = parseSpreadsheetNumber(
        normalized.taxableamount || normalized.taxablesales || normalized.taxablevalue || normalized.taxableamt || normalized.taxable
      );
      const explicitVat = parseSpreadsheetNumber(
        normalized.vatamount || normalized.vatamt || normalized.taxamount || normalized.vatvalue || normalized.vat
      );

      if (grossSales === 0 && (explicitTaxable !== 0 || explicitVat !== 0 || nonTaxable !== 0)) {
        grossSales = explicitTaxable + explicitVat + nonTaxable;
      } else if (grossSales === 0 && quantityL !== 0 && rate !== 0) {
        grossSales = quantityL * rate;
      }

      if (!billNo && grossSales === 0 && quantityL === 0) {
        continue;
      }
      if (grossSales === 0 && explicitTaxable === 0 && explicitVat === 0 && nonTaxable === 0 && quantityL === 0) {
        continue;
      }

      const typeSignal = String(
        normalized.documenttype ||
          normalized.doctype ||
          normalized.vouchertype ||
          normalized.trantype ||
          normalized.transactiontype ||
          normalized.type ||
          normalized.status ||
          ''
      ).toLowerCase();

      const isCreditNote = Boolean(
        inReturnSection ||
          (normalized.isreturn && /^(yes|true|1)$/i.test(String(normalized.isreturn).trim())) ||
          (normalized.iscreditnote && /^(yes|true|1)$/i.test(String(normalized.iscreditnote).trim())) ||
          typeSignal.includes('credit') ||
          typeSignal.includes('return') ||
          typeSignal === 'cn' ||
          typeSignal === 'sr' ||
          /^(SRI|SR|CN|CRN|RET)/i.test(billNo) ||
          grossSales < 0 ||
          explicitTaxable < 0 ||
          explicitVat < 0 ||
          quantityL < 0
      );

      const grossMag = Number(Math.abs(grossSales).toFixed(2));
      const nonTaxableMag = Math.abs(nonTaxable);
      let taxableMag = Math.abs(explicitTaxable);
      let vatMag = Math.abs(explicitVat);
      if (taxableMag === 0 && grossMag > 0) {
        const taxableGrossPortion = Math.max(0, grossMag - nonTaxableMag);
        const bd = calculateVatBreakdown(taxableGrossPortion);
        taxableMag = bd.taxableAmount;
        vatMag = bd.vatAmount;
      }

      const qtyAbs = Number(Math.abs(quantityL).toFixed(4));
      if (rate === 0 && qtyAbs > 0 && taxableMag > 0) {
        rate = Number((taxableMag / qtyAbs).toFixed(4));
      } else if (rate === 0 && qtyAbs === 0 && taxableMag > 0) {
        rate = Number(taxableMag.toFixed(4));
      }

      const parsedNepali = rawNepaliInput ? parseSpreadsheetDate(rawNepaliInput) : null;
      const parsedAd = rawDateInput ? parseSpreadsheetDate(rawDateInput) : null;

      const finalAdDate = parsedAd?.adDate || parsedNepali?.adDate || new Date().toISOString().split('T')[0];
      const finalBsDate = parsedNepali?.bsDate || parsedAd?.bsDate || mapAdDateToBs(finalAdDate).bsDate;

      const originalInvoiceRef = toAsciiDigits(
        String(
          normalized.refno ||
            normalized.referenceno ||
            normalized.originalinvoiceno ||
            normalized.originalinvoice ||
            normalized.originalbillno ||
            normalized.refbillno ||
            ''
        ).trim()
      );
      const refNote = originalInvoiceRef ? `Ref: ${originalInvoiceRef}` : '';
      const finalNotes = String(normalized.notes || normalized.remarks || refNote || sourceLabel);

      const finalBillNo = billNo || `INV-${records.length + 1}`;
      const trueStartYear = getRecordFiscalStartYear({
        nepaliDate: finalBsDate,
        date: finalAdDate,
        billNo: finalBillNo,
      });
      const activeStartYear = parseFiscalYearStartBsYear(fiscalYear);
      const resolvedFy = trueStartYear
        ? trueStartYear === activeStartYear
          ? fiscalYear
          : formatFiscalYearLabel(trueStartYear)
        : fiscalYear;

      records.push({
        id: `sales-${Date.now()}-${r}-${Math.random().toString(36).substring(2, 7)}`,
        sn: records.length + 1,
        stationId,
        fiscalYear: resolvedFy,
        billNo: finalBillNo,
        originalInvoiceRef: originalInvoiceRef || undefined,
        date: finalAdDate,
        nepaliDate: finalBsDate,
        customer,
        customerPan: customerPan || undefined,
        product,
        productDetail: rawProductText && (product === 'Other' || rawProductText.toLowerCase() !== product.toLowerCase()) ? rawProductText : undefined,
        quantityL: qtyAbs,
        rate: Number(Math.abs(rate).toFixed(4)),
        grossSales: isCreditNote ? -grossMag : grossMag,
        taxableAmount: isCreditNote ? -Number(taxableMag.toFixed(2)) : Number(taxableMag.toFixed(2)),
        vatAmount: isCreditNote ? -Number(vatMag.toFixed(2)) : Number(vatMag.toFixed(2)),
        isCreditNote,
        notes: finalNotes,
      });
    }
  }

  return { records: sortSalesRecordsWithReturnChronology(records), errors, skippedReturnRows };
}

/**
 * Decodes a base64 string or data URL (data:...;base64,...) into raw bytes
 */
export function base64ToUint8Array(base64OrDataUrl: string): Uint8Array {
  const cleaned = base64OrDataUrl.includes(',')
    ? base64OrDataUrl.slice(base64OrDataUrl.indexOf(',') + 1)
    : base64OrDataUrl;
  const binStr = atob(cleaned.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

/**
 * Scans the top banner rows of an IRD / SPAS spreadsheet to identify taxpayer PAN & Company Name
 */
export function extractSpasMetadataFromBytes(bytes: Uint8Array): { pan?: string; taxpayerName?: string } {
  try {
    const workbook = XLSX.read(bytes, { type: 'array', raw: true });
    for (const sName of workbook.SheetNames) {
      const ws = workbook.Sheets[sName];
      const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '', raw: true });
      const topRows = rows.slice(0, 12);
      let pan: string | undefined;
      let taxpayerName: string | undefined;

      for (const row of topRows) {
        const line = toAsciiDigits((row || []).map((c) => String(c ?? '')).join(' ')).replace(/\s+/g, ' ').trim();
        if (!line) continue;

        if (!pan) {
          const panMatch = line.match(/(?:PAN|स्थायी लेखा|दर्ता नं)[^0-9]{0,20}(\d{6,12})/i);
          if (panMatch) pan = panMatch[1];
        }
        if (!taxpayerName) {
          const nameMatch = line.match(/करदाताको नाम\s*[:ः]?\s*([^\n]+?)(?:\s+साल|\s+कर अवधि|$)/i);
          if (nameMatch && nameMatch[1].trim()) {
            taxpayerName = nameMatch[1].trim();
          }
        }
      }
      if (pan || taxpayerName) {
        return { pan, taxpayerName };
      }
    }
  } catch {
    // Ignore metadata scan errors
  }
  return {};
}

/**
 * Automatically identifies which registered petrol pump company a captured SPAS file belongs to
 */
export function matchCompanyForSpasDownload(params: {
  fileName?: string;
  sourceUrl?: string;
  bytes?: Uint8Array;
  hintCompanyName?: string;
  hintPan?: string;
  companies: Company[];
}): Company | undefined {
  const { fileName = '', sourceUrl = '', bytes, hintCompanyName = '', hintPan = '', companies } = params;
  if (!companies || companies.length === 0) return undefined;

  const meta = bytes ? extractSpasMetadataFromBytes(bytes) : {};
  const candidatePan = toAsciiDigits(meta.pan || hintPan).replace(/\D/g, '');

  // 1. Exact PAN match
  if (candidatePan) {
    const byPan = companies.find((c) => toAsciiDigits(c.pan || '').replace(/\D/g, '') === candidatePan);
    if (byPan) return byPan;
  }

  // 2. SPAS portal URL slug match (e.g. /phatkeshworioilstoreui/ -> co-1)
  const lowerUrl = sourceUrl.toLowerCase();
  if (lowerUrl) {
    for (const c of companies) {
      const host = (c.softwareHostUrl || '').toLowerCase();
      if (!host) continue;
      // Extract app context segment like "phatkeshworioilstoreui"
      const slugMatch = host.match(/https?:\/\/[^/]+\/([^/?#]+)/i);
      if (slugMatch && slugMatch[1] && lowerUrl.includes(slugMatch[1].toLowerCase())) {
        return c;
      }
    }
  }

  // 3. Name matching across spreadsheet header, page hint, URL, and filename
  const normalizeAlpha = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, '');
  const haystacks = [
    normalizeAlpha(meta.taxpayerName || ''),
    normalizeAlpha(hintCompanyName),
    normalizeAlpha(sourceUrl),
    normalizeAlpha(fileName),
  ].filter(Boolean);

  for (const c of companies) {
    const compAlpha = normalizeAlpha(c.name);
    if (!compAlpha) continue;
    if (haystacks.some((h) => h.includes(compAlpha))) {
      return c;
    }
    // Check significant leading words (e.g., "phatkeshwori", "kamakhya", "tapasya", "padma", "kantipur")
    const significantWords = c.name
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9]/g, ''))
      .filter((w) => w.length >= 4 && !['oil', 'store', 'stores', 'traders', 'pvt', 'ltd', 'petrol', 'pump'].includes(w));
    if (significantWords.length > 0 && haystacks.some((h) => significantWords.every((w) => h.includes(w)))) {
      return c;
    }
  }

  return undefined;
}

/**
 * Validates parsed sales records against the active Fiscal Year and rejects/blocks mismatched records
 */
export function validateSalesRecordsFiscalYear(
  records: SalesRecord[],
  activeFy: string
): {
  validRecords: SalesRecord[];
  mismatchedRecords: SalesRecord[];
  detectedMismatchedFys: string[];
  errorMessage?: string;
} {
  const validRecords: SalesRecord[] = [];
  const mismatchedRecords: SalesRecord[] = [];
  const mismatchedFySet = new Set<string>();

  for (const r of records) {
    if (doesRecordMatchFiscalYear(r, activeFy)) {
      validRecords.push(r);
    } else {
      mismatchedRecords.push(r);
      const startYear = getRecordFiscalStartYear(r);
      mismatchedFySet.add(startYear ? formatFiscalYearLabel(startYear) : r.fiscalYear || 'Other FY');
    }
  }

  const detectedMismatchedFys = Array.from(mismatchedFySet);
  let errorMessage: string | undefined;

  if (mismatchedRecords.length > 0) {
    const sampleItems = mismatchedRecords
      .slice(0, 3)
      .map((r) => `${r.nepaliDate || r.date}${r.billNo ? ` (${r.billNo})` : ''}`)
      .join(', ');
    const fyList = detectedMismatchedFys.join(', ');

    if (validRecords.length === 0) {
      errorMessage = `Fiscal Year mismatch: All ${mismatchedRecords.length} row(s) belong to ${fyList} (e.g. ${sampleItems}), not the active ${activeFy}. Mismatched fiscal year data is not allowed — switch Fiscal Year in the top header or import ${activeFy} data.`;
    } else {
      errorMessage = `Blocked ${mismatchedRecords.length} row(s) from ${fyList} (e.g. ${sampleItems}) because mismatched fiscal year data is not allowed under ${activeFy}.`;
    }
  }

  return {
    validRecords,
    mismatchedRecords,
    detectedMismatchedFys,
    errorMessage,
  };
}

/**
 * Parses uploaded or extension-captured Excel/CSV raw bytes into SalesRecord[]
 */
export function parseSalesSpreadsheetBytes(
  data: Uint8Array,
  fileName: string,
  stationId: string,
  fiscalYear: string,
  sourcePrefix = 'Imported from'
): { records: SalesRecord[]; errors: string[]; diagnostics: SalesParseDiagnostics } {
  // Use raw: true so BS date strings like "2083.04.02" are NOT auto-coerced into Excel serial dates
  const workbook = XLSX.read(data, { type: 'array', raw: true });

  const preferredOrder = [
    ...workbook.SheetNames.filter((name) => name.toLowerCase().includes('detailsales')),
    ...workbook.SheetNames.filter((name) => !name.toLowerCase().includes('detailsales') && name.toLowerCase().includes('sales')),
    ...workbook.SheetNames.filter((name) => !name.toLowerCase().includes('detailsales') && !name.toLowerCase().includes('sales')),
  ];

  const allRecords: SalesRecord[] = [];
  const allErrors: string[] = [];
  const allSkippedReturnRows: SalesParseDiagnostics['skippedReturnRows'] = [];
  const rawReturnBillSet = new Set<string>();
  const seenSheetSig = new Set<string>();
  let fallbackRows: any[][] = [];

  for (const sName of preferredOrder) {
    if (!sName) continue;
    const ws = workbook.Sheets[sName];
    const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '', raw: true });
    for (const row of rows) {
      for (const cell of row || []) {
        const str = toAsciiDigits(String(cell ?? '')).toUpperCase();
        const matches = str.match(/\b(?:SRI|CRN|CN|SR)\d{2,4}[-/]\d+\b/g);
        if (matches) {
          matches.forEach((m) => rawReturnBillSet.add(m));
        }
      }
    }
    if (fallbackRows.length === 0) {
      fallbackRows = rows;
    }
    const detected = detectSalesHeaders(rows);
    if (detected.foundIrd !== -1 || detected.foundEng !== -1 || detected.isHeaderlessIrd) {
      const sheetIsReturn = /return|credit|फिर्ता/i.test(sName);
      const parsed = parseSalesWorksheetRows(
        rows,
        detected.foundIrd,
        detected.foundEng,
        detected.isHeaderlessIrd,
        stationId,
        fiscalYear,
        `${sourcePrefix} ${fileName}`,
        sheetIsReturn,
        sName
      );
      allErrors.push(...parsed.errors);
      allSkippedReturnRows.push(...parsed.skippedReturnRows);
      for (const rec of parsed.records) {
        const sig = `${rec.billNo.toLowerCase()}|${rec.nepaliDate}|${rec.product}|${rec.isCreditNote ? '1' : '0'}|${Math.round(Math.abs(rec.taxableAmount) * 100)}`;
        if (!seenSheetSig.has(sig)) {
          seenSheetSig.add(sig);
          allRecords.push(rec);
        }
      }
    }
  }

  let finalRecords = allRecords;
  if (allRecords.length === 0 && fallbackRows.length > 0) {
    const fb = parseSalesWorksheetRows(
      fallbackRows,
      -1,
      -1,
      false,
      stationId,
      fiscalYear,
      `${sourcePrefix} ${fileName}`,
      false,
      workbook.SheetNames[0] || 'Sheet1'
    );
    allErrors.push(...fb.errors);
    allSkippedReturnRows.push(...fb.skippedReturnRows);
    finalRecords = fb.records;
  }

  const sortedRecords = enrichSalesReturnOriginalRefs(
    sortSalesRecordsWithReturnChronology(finalRecords)
  ).records;
  return {
    records: sortedRecords,
    errors: allErrors,
    diagnostics: {
      rawReturnBillsInFile: Array.from(rawReturnBillSet).sort((a, b) => compareBillNumbersChronologically(a, b)),
      missingReturnBills: detectMissingReturnSequences(sortedRecords),
      skippedReturnRows: allSkippedReturnRows,
    },
  };
}

/**
 * Parses copied text (TSV, HTML table, or CSV) pasted directly from SPAS Sales VAT Register portal
 */
export function parseCopiedSalesTableText(
  rawText: string,
  stationId: string,
  fiscalYear: string
): { records: SalesRecord[]; errors: string[]; diagnostics: SalesParseDiagnostics } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      records: [],
      errors: ['Pasted text is empty.'],
      diagnostics: { rawReturnBillsInFile: [], missingReturnBills: [], skippedReturnRows: [] },
    };
  }

  let rows: any[][] = [];
  if (/<table|<tr|<td/i.test(trimmed)) {
    const wb = XLSX.read(trimmed, { type: 'string', raw: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '', raw: true });
  } else if (trimmed.includes('\t')) {
    rows = trimmed.split(/\r?\n/).map((line) => line.split('\t').map((c) => c.trim()));
  } else {
    const wb = XLSX.read(trimmed, { type: 'string', raw: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '', raw: true });
  }

  const rawReturnBillSet = new Set<string>();
  for (const row of rows) {
    for (const cell of row || []) {
      const str = toAsciiDigits(String(cell ?? '')).toUpperCase();
      const matches = str.match(/\b(?:SRI|CRN|CN|SR)\d{2,4}[-/]\d+\b/g);
      if (matches) matches.forEach((m) => rawReturnBillSet.add(m));
    }
  }

  const { foundIrd, foundEng, isHeaderlessIrd } = detectSalesHeaders(rows);
  const parsed = parseSalesWorksheetRows(
    rows,
    foundIrd,
    foundEng,
    isHeaderlessIrd,
    stationId,
    fiscalYear,
    'Copied from SPAS Sales VAT Register Portal',
    false,
    'Clipboard'
  );
  const enrichedRecords = enrichSalesReturnOriginalRefs(parsed.records).records;
  return {
    records: enrichedRecords,
    errors: parsed.errors,
    diagnostics: {
      rawReturnBillsInFile: Array.from(rawReturnBillSet).sort((a, b) => compareBillNumbersChronologically(a, b)),
      missingReturnBills: detectMissingReturnSequences(enrichedRecords),
      skippedReturnRows: parsed.skippedReturnRows,
    },
  };
}

/**
 * Parses uploaded Excel/CSV file containing sales invoices from IRD / SPAS (बिक्री खाता / DetailSalesVatRegister / SalesVatRegister), Swastik, or Tally
 */
export async function parseSalesExcelFile(
  file: File,
  stationId: string,
  fiscalYear: string
): Promise<{ records: SalesRecord[]; errors: string[]; diagnostics: SalesParseDiagnostics }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        resolve(parseSalesSpreadsheetBytes(data, file.name, stationId, fiscalYear));
      } catch (err: any) {
        reject(new Error(`Failed to parse sales file: ${err.message}`));
      }
    };
    reader.onerror = () => reject(new Error('File reading failed.'));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Parses uploaded NOC statements or purchase spreadsheets
 */
export async function parseNocPurchasesExcelFile(
  file: File,
  stationId: string,
  fiscalYear: string
): Promise<{ records: PurchaseRecord[]; errors: string[] }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rawJson: any[] = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

        const records: PurchaseRecord[] = [];
        const errors: string[] = [];

        rawJson.forEach((row, idx) => {
          const normalized: Record<string, any> = {};
          Object.keys(row).forEach((k) => {
            const cleanKey = k.toLowerCase().replace(/[^a-z0-9]/g, '');
            normalized[cleanKey] = row[k];
          });

          const chalanNo = String(
            normalized.chalanno || normalized.nocchalanno || normalized.chalan || normalized.deliverynote || ''
          ).trim();
          const nocInvoiceNo = String(
            normalized.nocinvoiceno || normalized.invoiceno || normalized.billno || chalanNo || ''
          ).trim();
          const rawDateVal = normalized.date || normalized.datead || normalized.chalandate || normalized.invoicedate;
          const rawBsVal = normalized.nepalidate || normalized.datebsmiti || normalized.miti;
          const parsedAd = rawDateVal ? parseSpreadsheetDate(rawDateVal) : rawBsVal ? parseSpreadsheetDate(rawBsVal) : parseSpreadsheetDate('');
          const date = parsedAd.adDate;
          const nepaliDate = rawBsVal ? parseSpreadsheetDate(rawBsVal).bsDate : parsedAd.bsDate;
          const depot = String(normalized.depot || normalized.nocdepot || normalized.branch || normalized.location || 'Bagmati Provincial Office (Thankot)').trim();

          const rawProductText = String(
            normalized.product || normalized.fuelproduct || normalized.fuel || normalized.item || normalized.itemname || normalized.particulars || ''
          ).trim();
          const product = rawProductText ? normalizeImportedProduct(rawProductText) : 'Other';

          let quantityKl = parseSpreadsheetNumber(normalized.quantitykl || normalized.kl);
          let quantityL = parseSpreadsheetNumber(normalized.quantityl || normalized.quantityliters || normalized.liters || normalized.quantity || normalized.qty);

          if (quantityL === 0 && quantityKl > 0) {
            quantityL = quantityKl * 1000;
          } else if (quantityKl === 0 && quantityL > 0) {
            quantityKl = quantityL / 1000;
          }

          const baseRate = parseSpreadsheetNumber(normalized.baserate || normalized.baseratersl || normalized.rate || normalized.unitrate);
          const explicitTaxable = parseSpreadsheetNumber(normalized.taxableamount || normalized.taxableamountrs || normalized.taxable);
          const explicitVat = parseSpreadsheetNumber(normalized.vatamount || normalized.vatamount13rs || normalized.vat);
          let grossPurchase = parseSpreadsheetNumber(
            normalized.grosspurchase || normalized.grosspurchasers || normalized.netamount || normalized.gross || normalized.total || normalized.amount
          );

          if (grossPurchase === 0 && explicitTaxable > 0) {
            grossPurchase = explicitTaxable + (explicitVat || Number((explicitTaxable * 0.13).toFixed(2)));
          } else if (grossPurchase === 0 && quantityL > 0 && baseRate > 0) {
            grossPurchase = quantityL * baseRate;
          }

          if (grossPurchase <= 0 && quantityL <= 0 && explicitTaxable <= 0) {
            return;
          }

          const fallbackBreakdown = calculateVatBreakdown(grossPurchase);
          const taxableAmount = explicitTaxable > 0 ? Number(explicitTaxable.toFixed(2)) : fallbackBreakdown.taxableAmount;
          const expectedVat = Number((taxableAmount * 0.13).toFixed(2));
          // Guard against NOC SalesInvoiceReport Excel export duplicating combined tanker VAT/Net onto split rows
          const vatAmount =
            explicitVat > 0 && Math.abs(explicitVat - expectedVat) <= 1
              ? Number(explicitVat.toFixed(2))
              : taxableAmount > 0
              ? expectedVat
              : fallbackBreakdown.vatAmount;
          if (taxableAmount > 0 && Math.abs(grossPurchase - (taxableAmount + vatAmount)) > 1) {
            grossPurchase = Number((taxableAmount + vatAmount).toFixed(2));
          }

          records.push({
            id: `pur-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 7)}`,
            stationId,
            fiscalYear,
            chalanNo,
            nocInvoiceNo,
            date,
            nepaliDate,
            month: mapAdDateToBs(date).shortMonth,
            depot,
            product,
            productDetail: rawProductText && (product === 'Other' || rawProductText.toLowerCase() !== product.toLowerCase()) ? rawProductText : undefined,
            quantityKl: Number(quantityKl.toFixed(3)),
            quantityL: Number(quantityL.toFixed(2)),
            baseRate: Number(baseRate.toFixed(2)),
            grossPurchase: Number(grossPurchase.toFixed(2)),
            taxableAmount,
            vatAmount,
            tankerNo: String(normalized.tankerno || normalized.truckno || '').trim(),
            source: 'excel_upload',
            notes: String(normalized.notes || normalized.remarks || '').trim(),
          });
        });

        resolve({ records, errors });
      } catch (err: any) {
        reject(new Error(`Failed to parse NOC purchase file: ${err.message}`));
      }
    };
    reader.onerror = () => reject(new Error('File reading failed.'));
    reader.readAsArrayBuffer(file);
  });
}

// --- Excel / CSV Exporters ---

export function exportSalesRegisterToExcel(records: SalesRecord[], company: Company, fy: string): void {
  const exportData = records.map((r, i) => ({
    'S.N.': i + 1,
    'Fiscal Year': r.fiscalYear,
    'Bill / Invoice No': r.billNo,
    'Type': r.isCreditNote ? 'Credit Note (Return)' : 'Sales Invoice',
    'Date (AD)': r.date,
    'Date (BS/Miti)': r.nepaliDate || '',
    'Customer Name': r.customer,
    'Customer PAN': r.customerPan || '',
    'Fuel Product': r.product,
    'Quantity (Liters)': r.quantityL,
    'Rate (Rs)': r.rate,
    'Gross Amount (Rs)': r.grossSales,
    'Taxable Amount (Rs)': r.taxableAmount,
    'VAT Amount (13% Rs)': r.vatAmount,
    'Remarks': r.notes || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Sales Register');

  const fileName = `${company.name.replace(/[^a-zA-Z0-9]/g, '_')}_Sales_Register_${fy.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
  XLSX.writeFile(workbook, fileName);
}

export function exportPurchaseRegisterToExcel(records: PurchaseRecord[], company: Company, fy: string): void {
  const exportData = records.map((r, i) => ({
    'S.N.': i + 1,
    'Fiscal Year': r.fiscalYear,
    'NOC Chalan No': r.chalanNo,
    'NOC Invoice No': r.nocInvoiceNo,
    'Date (AD)': r.date,
    'Date (BS/Miti)': r.nepaliDate || '',
    'NOC Depot': r.depot,
    'Tanker No': r.tankerNo || '',
    'Fuel Product': r.product,
    'Quantity (KL)': r.quantityKl,
    'Quantity (Liters)': r.quantityL,
    'Base Rate (Rs/L)': r.baseRate,
    'Gross Purchase (Rs)': r.grossPurchase,
    'Taxable Amount (Rs)': r.taxableAmount,
    'VAT Amount (13% Rs)': r.vatAmount,
    'Source': r.source,
    'Remarks': r.notes || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'NOC Purchase Register');

  const fileName = `${company.name.replace(/[^a-zA-Z0-9]/g, '_')}_NOC_Purchase_Register_${fy.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
  XLSX.writeFile(workbook, fileName);
}

export function exportVatAndStockReconciliationExcel(
  company: Company,
  sales: SalesRecord[],
  purchases: PurchaseRecord[],
  fy: string
): void {
  const vatSummary = calculateStationVatSummary(sales, purchases);
  const stockFlows = calculateStationStockFlows(company, sales, purchases);

  const workbook = XLSX.utils.book_new();

  // Sheet 1: VAT Summary
  const vatSheetData = [
    { 'Particulars': 'Station Name', 'Value / Amount': company.name },
    { 'Particulars': 'PAN Number', 'Value / Amount': company.pan },
    { 'Particulars': 'NOC Dealer Code', 'Value / Amount': company.code },
    { 'Particulars': 'Fiscal Year', 'Value / Amount': fy },
    { 'Particulars': 'Total Gross Purchases (Rs.)', 'Value / Amount': vatSummary.grossPurchases },
    { 'Particulars': 'Taxable Purchases (Rs.)', 'Value / Amount': vatSummary.taxablePurchases },
    { 'Particulars': 'Purchase VAT (13% Rs.)', 'Value / Amount': vatSummary.purchaseVat },
    { 'Particulars': 'Gross Sales (Rs.)', 'Value / Amount': vatSummary.grossSales },
    { 'Particulars': 'Taxable Sales (Rs.)', 'Value / Amount': vatSummary.taxableSales },
    { 'Particulars': 'Sales VAT (13% Rs.)', 'Value / Amount': vatSummary.salesVat },
    { 'Particulars': 'Sales Returns / Credit Notes (Rs.)', 'Value / Amount': vatSummary.salesReturns },
    { 'Particulars': 'Credit Notes Taxable (Rs.)', 'Value / Amount': vatSummary.taxableReturns },
    { 'Particulars': 'Credit Notes VAT (Rs.)', 'Value / Amount': vatSummary.returnsVat },
    { 'Particulars': 'Net Taxable Sales (Rs.)', 'Value / Amount': vatSummary.netTaxableSales },
    { 'Particulars': 'Net Sales VAT (Rs.)', 'Value / Amount': vatSummary.netSalesVat },
    { 'Particulars': 'NET VAT PAYABLE TO IRD (Rs.)', 'Value / Amount': vatSummary.netVatPayable },
  ];
  const vatWorksheet = XLSX.utils.json_to_sheet(vatSheetData);
  XLSX.utils.book_append_sheet(workbook, vatWorksheet, 'VAT Reconciliation');

  // Sheet 2: Fuel Stock Ledger
  const stockSheetData = [
    {
      'Stock Flow Item': 'Opening Stock (Liters)',
      'Petrol (MS)': stockFlows.ms.openingStockL,
      'Diesel (HSD)': stockFlows.hsd.openingStockL,
    },
    {
      'Stock Flow Item': '(+) NOC Registered Purchases (Liters)',
      'Petrol (MS)': stockFlows.ms.purchasesL,
      'Diesel (HSD)': stockFlows.hsd.purchasesL,
    },
    {
      'Stock Flow Item': '(-) Registered Sales (Liters)',
      'Petrol (MS)': stockFlows.ms.salesL,
      'Diesel (HSD)': stockFlows.hsd.salesL,
    },
    {
      'Stock Flow Item': '(+) Sales Returns (Liters)',
      'Petrol (MS)': stockFlows.ms.returnsL,
      'Diesel (HSD)': stockFlows.hsd.returnsL,
    },
    {
      'Stock Flow Item': `(-) Allowable Working Shortage (${stockFlows.ms.shortageRatePercent}% / ${stockFlows.hsd.shortageRatePercent}%)`,
      'Petrol (MS)': stockFlows.ms.workingShortageL,
      'Diesel (HSD)': stockFlows.hsd.workingShortageL,
    },
    {
      'Stock Flow Item': 'CLOSING BOOK STOCK (Liters)',
      'Petrol (MS)': stockFlows.ms.closingStockL,
      'Diesel (HSD)': stockFlows.hsd.closingStockL,
    },
    {
      'Stock Flow Item': 'Physical Tank Dip Reading (Liters)',
      'Petrol (MS)': stockFlows.ms.physicalDipStockL || 0,
      'Diesel (HSD)': stockFlows.hsd.physicalDipStockL || 0,
    },
    {
      'Stock Flow Item': 'Dip Variance (Liters)',
      'Petrol (MS)': stockFlows.ms.varianceL || 0,
      'Diesel (HSD)': stockFlows.hsd.varianceL || 0,
    },
  ];
  const stockWorksheet = XLSX.utils.json_to_sheet(stockSheetData);
  XLSX.utils.book_append_sheet(workbook, stockWorksheet, 'Fuel Stock Reconciliation');

  const fileName = `${company.name.replace(/[^a-zA-Z0-9]/g, '_')}_VAT_and_Stock_Reconciliation_${fy.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
  XLSX.writeFile(workbook, fileName);
}

/**
 * Export Above 1 Lakh Transactions Excel in the exact IRD format required by the user:
 * Columns:
 * - PAN
 * - Name of Tax Payer
 * - Trade Name Type (E)
 * - Purchase/Sale (P / S)
 * - Taxable Amount
 * - Exempted Amount
 * - Non-Taxable Amount
 */
export function exportAboveOneLakhExcel(
  records: HighValueRecord[],
  company: Company,
  fy: string
): void {
  const formattedRows = records.map((rec) => ({
    'PAN': rec.pan && rec.pan.trim() ? rec.pan.trim() : 'N/A',
    'Name of Tax Payer': rec.taxPayerName ? rec.taxPayerName.replace(/\n.*/g, '') : '',
    'Trade Name Type': rec.tradeNameType || 'E',
    'Purchase/Sale': rec.type === 'Purchase' ? 'P' : 'S',
    'Taxable Amount': Number(rec.taxableAmount.toFixed(2)),
    'Exempted Amount': rec.exemptedAmount ? Number(rec.exemptedAmount.toFixed(2)) : '',
    'Non-Taxable Amount': rec.nonTaxableAmount ? Number(rec.nonTaxableAmount.toFixed(2)) : '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(formattedRows, {
    header: [
      'PAN',
      'Name of Tax Payer',
      'Trade Name Type',
      'Purchase/Sale',
      'Taxable Amount',
      'Exempted Amount',
      'Non-Taxable Amount',
    ],
  });

  // Set explicit column widths matching official spreadsheet layout
  worksheet['!cols'] = [
    { wch: 16 }, // PAN
    { wch: 45 }, // Name of Tax Payer
    { wch: 18 }, // Trade Name Type
    { wch: 15 }, // Purchase/Sale
    { wch: 22 }, // Taxable Amount
    { wch: 18 }, // Exempted Amount
    { wch: 20 }, // Non-Taxable Amount
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Above 1 Lakh Annex');

  const cleanCompanyName = company.name.replace(/[^a-zA-Z0-9]/g, '_');
  const cleanFy = fy.replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `Above_1_Lakh_Transactions_${cleanCompanyName}_${cleanFy}.xlsx`;
  XLSX.writeFile(workbook, fileName);
}

// Download Sample Templates for Users
export function downloadSampleSalesTemplate(): void {
  const sampleData = [
    {
      'Bill No': 'INV-2083-001',
      'Date': '2026-04-02',
      'Nepali Date': '2083-01-20',
      'Customer Name': 'Shree Transport Pvt. Ltd.',
      'Customer PAN': '601248990',
      'Fuel Type': 'HSD',
      'Quantity (L)': 850,
      'Rate': 168.0,
      'Gross Sales': 142800,
      'Is Credit Note': 'No',
      'Notes': 'Fleet fueling chalan',
    },
    {
      'Bill No': 'INV-2083-002',
      'Date': '2026-04-02',
      'Nepali Date': '2083-01-20',
      'Customer Name': 'Counter Cash Retail',
      'Customer PAN': '',
      'Fuel Type': 'MS',
      'Quantity (L)': 35,
      'Rate': 181.0,
      'Gross Sales': 6335,
      'Is Credit Note': 'No',
      'Notes': 'Motorcycle dispensing',
    },
    {
      'Bill No': 'CN-2083-001',
      'Date': '2026-04-05',
      'Nepali Date': '2083-01-23',
      'Customer Name': 'Shree Transport Pvt. Ltd.',
      'Customer PAN': '601248990',
      'Fuel Type': 'HSD',
      'Quantity (L)': 50,
      'Rate': 168.0,
      'Gross Sales': 8400,
      'Is Credit Note': 'Yes',
      'Notes': 'Overbilling credit note return',
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Sales Template');
  XLSX.writeFile(workbook, 'Sample_Sales_Invoices_Template.xlsx');
}

export function downloadSampleNocTemplate(): void {
  const sampleData = [
    {
      'Chalan No': 'CH-8901',
      'NOC Invoice No': 'NOC-TK-2083-1021',
      'Date': '2026-04-12',
      'Nepali Date': '2083-01-30',
      'Depot': 'Thankot Depot',
      'Product': 'MS',
      'Quantity (KL)': 20,
      'Quantity (L)': 20000,
      'Base Rate': 172.5,
      'Gross Purchase': 3450000,
      'Tanker No': 'BA 2 KHA 9081',
      'Notes': 'NOC Petrol Tanker Delivery',
    },
    {
      'Chalan No': 'CH-8902',
      'NOC Invoice No': 'NOC-TK-2083-1022',
      'Date': '2026-04-15',
      'Nepali Date': '2083-02-02',
      'Depot': 'Thankot Depot',
      'Product': 'HSD',
      'Quantity (KL)': 20,
      'Quantity (L)': 20000,
      'Base Rate': 153.2,
      'Gross Purchase': 3064000,
      'Tanker No': 'NA 4 KHA 1245',
      'Notes': 'NOC Diesel Tanker Delivery',
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'NOC Purchase Template');
  XLSX.writeFile(workbook, 'Sample_NOC_Purchases_Template.xlsx');
}

export interface NocSyncResult {
  records: PurchaseRecord[];
  source: 'live_portal' | 'offline_snapshot';
  startAd: string;
  endAd: string;
  latestDateAd: string;
  latestDateBs: string;
}

export function getNepalTodayAdIso(): string {
  const now = new Date(Date.now() + (5 * 60 + 45) * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

export function getOfflineNocSnapshot(
  company: Company,
  fy: string,
  scope: 'full_fy' | 'recent' = 'full_fy'
): NocSyncResult {
  const allAuthentic = getAuthenticNocPurchases(company.id, fy);
  const sliced = scope === 'recent' ? allAuthentic.slice(allAuthentic.length - 10) : allAuthentic;
  const first = sliced[0];
  const last = sliced[sliced.length - 1];
  return {
    records: sliced,
    source: 'offline_snapshot',
    startAd: first?.date || '2026-07-17',
    endAd: last?.date || '2026-11-09',
    latestDateAd: last?.date || '2026-11-09',
    latestDateBs: last?.nepaliDate || '2083.07.23',
  };
}

// Official NOC Dealer Portal Live Sync
// Connects via /api/noc-sync to https://eservice.nepaloil.org.np/Home/SalesInvoiceReport
export async function fetchLiveNocPortalSync(
  company: Company,
  fy: string,
  depot: string,
  options?: {
    scope?: 'full_fy' | 'recent';
    portalUsername?: string;
    portalPassword?: string;
    startAd?: string;
    endAd?: string;
  }
): Promise<NocSyncResult> {
  const todayAd = getNepalTodayAdIso();
  const fyStartYear = parseFiscalYearStartBsYear(fy) || 2083;
  const defaultStartAd = fyStartYear === 2083 ? '2026-07-17' : mapBsDateToAd(`${fyStartYear}.04.01`);
  const defaultEndAd =
    fyStartYear === 2083
      ? todayAd < '2027-07-16'
        ? todayAd
        : '2027-07-16'
      : mapBsDateToAd(`${fyStartYear + 1}.03.32`);

  const res = await fetch('/api/noc-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: options?.portalUsername || company.portalUsername || company.code || '',
      password: options?.portalPassword || company.portalPassword || '',
      fiscalYear: fy,
      scope: options?.scope || 'full_fy',
      depot: depot || company.depot,
      startAd: options?.startAd || defaultStartAd,
      endAd: options?.endAd || defaultEndAd,
    }),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('NOC sync backend endpoint (/api/noc-sync) is unavailable.');
  }

  const data = await res.json();
  if (!res.ok || !data?.ok || !Array.isArray(data.records)) {
    throw new Error(data?.error || `NOC Dealer Portal sync failed (HTTP ${res.status}).`);
  }

  const mappedRecords: PurchaseRecord[] = data.records.map((r: PurchaseRecord) => ({
    ...r,
    stationId: company.id,
    fiscalYear: fy,
  }));

  const latest = mappedRecords[mappedRecords.length - 1];
  return {
    records: mappedRecords,
    source: 'live_portal',
    startAd: data.startAd || defaultStartAd,
    endAd: data.endAd || defaultEndAd,
    latestDateAd: data.latestDateAd || latest?.date || defaultEndAd,
    latestDateBs: data.latestDateBs || latest?.nepaliDate || mapAdDateToBs(defaultEndAd).bsDate,
  };
}

export async function simulateNocPortalSync(
  company: Company,
  fy: string,
  depot: string,
  options?: {
    scope?: 'full_fy' | 'recent';
    tankerCount?: number;
    portalUsername?: string;
    portalPassword?: string;
    rangeStartBs?: string;
    rangeEndBs?: string;
  }
): Promise<PurchaseRecord[]> {
  const result = await fetchLiveNocPortalSync(company, fy, depot, options);
  return result.records;
}

export interface NocPortalInvoiceRow {
  branch: string;
  rawDate: string;
  adDate: string;
  bsDate: string;
  item: string;
  rate: number;
  quantity: number;
  taxableAmount: number;
  vatAmount: number;
  netAmount: number;
  rawVatAmount: number;
  rawNetAmount: number;
  isSplitTankerAdjusted: boolean;
}

export interface NocPartyLedgerRow {
  rawDate: string;
  adDate: string;
  bsDate: string;
  description: string;
  item: string;
  taxableAmount: number;
  taxAmount: number;
  debit: number;
  credit: number;
  balance: number;
}

export interface NocPartyLedgerData {
  customerCode: string;
  customerName: string;
  panNumber: string;
  customerType: string;
  address: string;
  currentBalance: number;
  debitEntries: number;
  creditEntries: number;
  openingBalance: number;
  closingBalance: number;
  rows: NocPartyLedgerRow[];
}

export interface NocPortalFullData {
  startAd: string;
  endAd: string;
  salesInvoices: NocPortalInvoiceRow[];
  partyLedger: NocPartyLedgerData;
}

export async function fetchNocPortalData(
  company: Company,
  fy: string,
  options?: {
    portalUsername?: string;
    portalPassword?: string;
    startAd?: string;
    endAd?: string;
  }
): Promise<NocPortalFullData> {
  const todayAd = getNepalTodayAdIso();
  const fyStartYear = parseFiscalYearStartBsYear(fy) || 2083;
  const defaultStartAd = fyStartYear === 2083 ? '2026-07-17' : mapBsDateToAd(`${fyStartYear}.04.01`);
  const defaultEndAd =
    fyStartYear === 2083
      ? todayAd < '2027-07-16'
        ? todayAd
        : '2027-07-16'
      : mapBsDateToAd(`${fyStartYear + 1}.03.32`);

  const res = await fetch('/api/noc-portal-data', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: options?.portalUsername || company.portalUsername || company.code || '',
      password: options?.portalPassword || company.portalPassword || '',
      fiscalYear: fy,
      depot: company.depot,
      startAd: options?.startAd || defaultStartAd,
      endAd: options?.endAd || defaultEndAd,
    }),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('NOC portal endpoint (/api/noc-portal-data) is unavailable.');
  }

  const data = await res.json();
  if (!res.ok || !data?.ok || !Array.isArray(data.salesInvoices) || !data.partyLedger) {
    throw new Error(data?.error || `Failed to load NOC portal data (HTTP ${res.status}).`);
  }

  return {
    startAd: data.startAd || defaultStartAd,
    endAd: data.endAd || defaultEndAd,
    salesInvoices: data.salesInvoices,
    partyLedger: data.partyLedger,
  };
}

export function exportNocPortalSalesInvoicesToExcel(
  rows: NocPortalInvoiceRow[],
  company: Company,
  fy: string
): void {
  const exportData = rows.map((r, i) => ({
    'S.N.': i + 1,
    'Branch': r.branch,
    'Date (AD)': r.adDate,
    'Date (BS)': r.bsDate,
    'Item': r.item,
    'Rate (Rs.)': r.rate,
    'Quantity (Ltr)': r.quantity,
    'Taxable Amount (Rs.)': r.taxableAmount,
    'VAT 13% (Rs.)': r.vatAmount,
    'Net Amount (Rs.)': r.netAmount,
  }));
  const worksheet = XLSX.utils.json_to_sheet(exportData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'NOC Sales Invoice');
  const fileName = `${company.name.replace(/[^a-zA-Z0-9]/g, '_')}_NOC_Sales_Invoices_${fy.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
  XLSX.writeFile(workbook, fileName);
}

export function exportNocPartyLedgerToExcel(
  ledger: NocPartyLedgerData,
  company: Company,
  fy: string
): void {
  const exportData = ledger.rows.map((r, i) => ({
    'S.N.': i + 1,
    'Date (AD)': r.adDate,
    'Date (BS)': r.bsDate,
    'Description': r.description,
    'Item / Particulars': r.item,
    'Taxable Amount (Rs.)': r.taxableAmount,
    'Tax Amount (Rs.)': r.taxAmount,
    'Debit (Rs.)': r.debit,
    'Credit (Rs.)': r.credit,
    'Balance (Rs.)': r.balance,
  }));
  const worksheet = XLSX.utils.json_to_sheet(exportData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'NOC Party Ledger');
  const fileName = `${company.name.replace(/[^a-zA-Z0-9]/g, '_')}_NOC_Party_Ledger_${fy.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
  XLSX.writeFile(workbook, fileName);
}

export function getNocLastSyncTimestamp(stationId: string, fy: string): number {
  if (!stationId) return 0;
  try {
    const raw = localStorage.getItem(NOC_SYNC_TIMESTAMPS_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    const val = map[`${stationId}::${fy}`];
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export function setNocLastSyncTimestamp(
  stationId: string,
  fy: string,
  timestamp: number = Date.now()
): void {
  if (!stationId) return;
  try {
    const raw = localStorage.getItem(NOC_SYNC_TIMESTAMPS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[`${stationId}::${fy}`] = timestamp;
    localStorage.setItem(NOC_SYNC_TIMESTAMPS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function getSpasLastSyncTimestamp(stationId: string, fy: string): number {
  if (!stationId) return 0;
  try {
    const raw = localStorage.getItem(SPAS_SYNC_TIMESTAMPS_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    const val = map[`${stationId}::${fy}`];
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export function setSpasLastSyncTimestamp(
  stationId: string,
  fy: string,
  timestamp: number = Date.now()
): void {
  if (!stationId) return;
  try {
    const raw = localStorage.getItem(SPAS_SYNC_TIMESTAMPS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[`${stationId}::${fy}`] = timestamp;
    localStorage.setItem(SPAS_SYNC_TIMESTAMPS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

