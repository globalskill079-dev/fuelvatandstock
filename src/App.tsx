import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { Company, SalesRecord, PurchaseRecord } from './types';
import {
  loadStoredCompanies,
  saveStoredCompanies,
  loadStoredSales,
  loadPersistedSalesFromDb,
  saveStoredSales,
  loadStoredPurchases,
  loadPersistedPurchasesFromDb,
  saveStoredPurchases,
  loadActiveStationId,
  saveActiveStationId,
  loadActiveFy,
  saveActiveFy,
  clearAllApplicationData,
  pullRemotePumpVatStockData,
  base64ToUint8Array,
  matchCompanyForSpasDownload,
  parseSalesSpreadsheetBytes,
  parseCopiedSalesTableText,
  validateSalesRecordsFiscalYear,
  sortSalesRecordsWithReturnChronology,
  enrichSalesReturnOriginalRefs,
  mergeUniquePurchaseRecords,
  reconcileLiveNocPurchaseRecords,
  fetchLiveNocPortalSync,
  getNocLastSyncTimestamp,
  setNocLastSyncTimestamp,
  getSpasLastSyncTimestamp,
  setSpasLastSyncTimestamp,
  NOC_BACKGROUND_SYNC_INTERVAL_MS,
  SalesParseDiagnostics,
} from './utils/storageAndExport';
import {
  doesRecordMatchFiscalYear,
  formatRegisterDualDates,
  getFiscalYearAdBounds,
  getRunningNepaliMonthAdBounds,
  mapAdDateToBs,
  parseFiscalYearStartBsYear,
} from './utils/nepalCalendar';

function getDefaultSyncDateRange(fy: string): { startAd: string; endAd: string } {
  const fyBounds = getFiscalYearAdBounds(fy);
  const monthBounds = getRunningNepaliMonthAdBounds(fy);
  if (monthBounds.endAd >= fyBounds.startAd && monthBounds.endAd <= fyBounds.adEndFull) {
    return { startAd: monthBounds.startAd, endAd: monthBounds.endAd };
  }
  return { startAd: fyBounds.startAd, endAd: fyBounds.endAd };
}

import { TopHeader, AppTheme } from './components/TopHeader';
import { NavBar, ActiveNavTab } from './components/NavBar';
import { SalesRegisterView } from './components/SalesRegisterView';
import { PurchaseRegisterView } from './components/PurchaseRegisterView';
import { ReturnRegisterView } from './components/ReturnRegisterView';
import { VatStockRegisterView } from './components/VatStockRegisterView';
import { VatSummaryMonthlyView } from './components/VatSummaryMonthlyView';
import { AboveOneLakhView } from './components/AboveOneLakhView';
import { StationsView } from './components/StationsView';
import { SettingsModal } from './components/SettingsModal';

import { AddStationModal } from './components/AddStationModal';
import { NocPortalSyncModal } from './components/NocPortalSyncModal';
import { ImportSalesModal, SalesImportMode, PendingSpasReview } from './components/ImportSalesModal';
import { ImportPurchasesModal } from './components/ImportPurchasesModal';
import { ManualSalesModal } from './components/ManualSalesModal';
import { ManualPurchaseModal } from './components/ManualPurchaseModal';
import { NepalCalendarModal } from './components/NepalCalendarModal';
import { FirebaseSyncModal } from './components/FirebaseSyncModal';
import {
  auth,
  checkQuotaError,
  QuotaExceededSyncError,
  signInWithGoogle,
  signOutFirebase,
} from './firebase';
import {
  checkAndPullFromFirestore,
  previewCloudSyncPlan,
  uploadWorkspaceToFirestore,
  UploadSyncResult,
} from './utils/firebaseSync';

import { CheckCircle2, Settings, Building2, Plus } from 'lucide-react';

const THEME_STORAGE_KEY = 'autovat_nepal_theme';

const fallbackCompany: Company = {
  id: '',
  name: 'No Petrol Pump Added',
  location: 'Nepal',
  code: '',
  pan: '',
  portalLoginSet: false,
  softwareLinked: false,
  salesCount: 0,
  salesInvoices: 0,
  creditNotesCount: 0,
  purchasesCount: 0,
  vatSummaryRs: 0,
  totalVatStockLiters: 0,
  petrolStockL: 0,
  dieselStockL: 0,
  msOpeningStockL: 0,
  hsdOpeningStockL: 0,
  depot: 'Thankot Depot',
};

export default function App() {
  const [theme, setTheme] = useState<AppTheme>(() => {
    return (localStorage.getItem(THEME_STORAGE_KEY) as AppTheme) || 'blue-light';
  });

  const [companies, setCompanies] = useState<Company[]>(() => {
    return loadStoredCompanies();
  });

  const [activeCompanyId, setActiveCompanyId] = useState<string>(() => {
    const stored = loadActiveStationId();
    if (stored && companies.some((c) => c.id === stored)) return stored;
    return companies[0]?.id || '';
  });

  const [selectedFy, setSelectedFy] = useState<string>(loadActiveFy);
  const [syncDateRange, setSyncDateRange] = useState<{ startAd: string; endAd: string }>(() =>
    getDefaultSyncDateRange(loadActiveFy())
  );
  const [currentTab, setCurrentTab] = useState<ActiveNavTab>('sales');

  const [salesRecords, setSalesRecords] = useState<SalesRecord[]>(loadStoredSales);
  const [purchaseRecords, setPurchaseRecords] = useState<PurchaseRecord[]>(loadStoredPurchases);

  // Apply theme class to html root
  useEffect(() => {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  // Toast Notification
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3500);
  }, []);

  // Active Station
  const activeCompany = companies.find((c) => c.id === activeCompanyId) || companies[0] || fallbackCompany;

  // Filtered station & fiscal-year datasets (strictly exclude mismatched FY records)
  const fySales = salesRecords.filter((s) => doesRecordMatchFiscalYear(s, selectedFy));
  const fyPurchases = purchaseRecords.filter((p) => doesRecordMatchFiscalYear(p, selectedFy));
  const currentSales = activeCompany.id ? fySales.filter((s) => s.stationId === activeCompany.id) : [];
  const currentPurchases = activeCompany.id ? fyPurchases.filter((p) => p.stationId === activeCompany.id) : [];

  // Modals state
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAddStationOpen, setIsAddStationOpen] = useState(false);
  const [editingStation, setEditingStation] = useState<Company | null>(null);
  const [isNocSyncOpen, setIsNocSyncOpen] = useState(false);
  const [isImportSalesOpen, setIsImportSalesOpen] = useState(false);
  const [pendingSpasReview, setPendingSpasReview] = useState<PendingSpasReview | null>(null);
  const [isSyncingSpas, setIsSyncingSpas] = useState(false);
  const [isImportPurchasesOpen, setIsImportPurchasesOpen] = useState(false);
  const [isManualSalesOpen, setIsManualSalesOpen] = useState(false);
  const [manualSalesDefaultReturn, setManualSalesDefaultReturn] = useState(false);
  const [isManualPurchaseOpen, setIsManualPurchaseOpen] = useState(false);
  const [isGlobalCalendarOpen, setIsGlobalCalendarOpen] = useState(false);
  const [isCloudSyncOpen, setIsCloudSyncOpen] = useState(false);

  // Firebase Auth & Quota-Safe Sync State
  const [idbHydrated, setIdbHydrated] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('autovat_firebase_autosync');
    return saved !== '0';
  });
  const [lastUploadResult, setLastUploadResult] = useState<UploadSyncResult | null>(null);
  const [lastCloudSyncedAt, setLastCloudSyncedAt] = useState<number | null>(null);
  const [cloudQuotaError, setCloudQuotaError] = useState<{ message: string; isFreeReadUnits: boolean } | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const cloudSyncInFlightRef = useRef(false);
  const initialCloudCheckedUidRef = useRef<string | null>(null);
  const [syncTimestampTick, setSyncTimestampTick] = useState(0);

  // Station Management Handlers
  const handleSelectCompany = (id: string) => {
    setActiveCompanyId(id);
    saveActiveStationId(id);
    const matched = companies.find((c) => c.id === id);
    if (matched) {
      showToast(`Switched active pump to ${matched.name}`);
    }
  };

  const handleSelectFy = (fy: string) => {
    setSelectedFy(fy);
    saveActiveFy(fy);
    setSyncDateRange(getDefaultSyncDateRange(fy));
    showToast(`Fiscal Year set to ${fy}`);
  };

  const handleResetSyncDateRange = () => {
    const bounds = getFiscalYearAdBounds(selectedFy);
    setSyncDateRange({ startAd: bounds.startAd, endAd: bounds.endAd });
  };

  const handleSaveCompany = (station: Company) => {
    const existingIndex = companies.findIndex((c) => c.id === station.id);
    let updated: Company[];
    if (existingIndex >= 0) {
      updated = [...companies];
      updated[existingIndex] = station;
      showToast(`Updated settings for ${station.name}`);
    } else {
      updated = [...companies, station];
      setActiveCompanyId(station.id);
      saveActiveStationId(station.id);
      showToast(`Added new petrol pump: ${station.name}`);
    }
    setCompanies(updated);
    saveStoredCompanies(updated);
  };

  const handleDeleteCompany = (stationId: string) => {
    const filtered = companies.filter((c) => c.id !== stationId);
    setCompanies(filtered);
    saveStoredCompanies(filtered);

    if (activeCompanyId === stationId) {
      const nextId = filtered[0]?.id || '';
      setActiveCompanyId(nextId);
      saveActiveStationId(nextId);
    }
    showToast('Station removed.');
  };

  const mergeStationSalesRecords = useCallback(
    (
      allSales: SalesRecord[],
      incomingValid: SalesRecord[],
      targetStationId: string,
      fy: string
    ): { updated: SalesRecord[]; addedCount: number; skippedCount: number; updatedRefCount: number } => {
      const getSig = (r: SalesRecord) =>
        `${(r.billNo || '').trim().toLowerCase()}|${(r.nepaliDate || r.date || '').trim().replace(/[-/]/g, '.')}|${(r.product || '').trim().toLowerCase()}|${r.isCreditNote ? 'cn' : 'si'}|${Math.round(Math.abs(r.taxableAmount) * 100)}`;
      const getBillTypeKey = (r: SalesRecord) =>
        `${(r.billNo || '').trim().toLowerCase()}|${r.isCreditNote ? 'cn' : 'si'}`;
      const existingForTarget = allSales.filter(
        (s) => s.stationId === targetStationId && doesRecordMatchFiscalYear(s, fy)
      );
      const existingSigs = new Set(existingForTarget.map(getSig));
      const existingBillTypes = new Set(
        existingForTarget.filter((r) => Boolean((r.billNo || '').trim())).map(getBillTypeKey)
      );
      const incomingRefByBill: Record<string, string> = {};
      incomingValid.forEach((r) => {
        if ((r.isCreditNote || r.taxableAmount < 0) && r.billNo && r.originalInvoiceRef && r.originalInvoiceRef !== '-') {
          incomingRefByBill[r.billNo.trim().toUpperCase()] = r.originalInvoiceRef.trim();
        }
      });
      const uniqueNew = incomingValid.filter(
        (r) =>
          !existingSigs.has(getSig(r)) &&
          !((r.billNo || '').trim() && existingBillTypes.has(getBillTypeKey(r)))
      );
      const skippedCount = incomingValid.length - uniqueNew.length;
      const combined = sortSalesRecordsWithReturnChronology([...uniqueNew, ...allSales]);
      const enriched = enrichSalesReturnOriginalRefs(combined, incomingRefByBill);
      return {
        updated: enriched.records,
        addedCount: uniqueNew.length,
        skippedCount,
        updatedRefCount: enriched.updatedCount,
      };
    },
    []
  );

  // Sales Handlers
  const handleAddSalesRecords = (records: SalesRecord[], mode: SalesImportMode = 'append') => {
    const { validRecords, errorMessage } = validateSalesRecordsFiscalYear(records, selectedFy);
    if (validRecords.length === 0) {
      if (errorMessage) {
        showToast(errorMessage);
      }
      return;
    }

    const targetStationId = validRecords[0]?.stationId || activeCompany.id;
    let updated: SalesRecord[];
    if (mode === 'replace' && targetStationId) {
      const existingForTarget = salesRecords.filter(
        (s) => s.stationId === targetStationId && doesRecordMatchFiscalYear(s, selectedFy)
      );
      const prevRefs: Record<string, string> = {};
      existingForTarget.forEach((r) => {
        if ((r.isCreditNote || r.taxableAmount < 0) && r.billNo && r.originalInvoiceRef && r.originalInvoiceRef !== '-') {
          prevRefs[r.billNo.trim().toUpperCase()] = r.originalInvoiceRef.trim();
        }
      });
      const enrichedIncoming = enrichSalesReturnOriginalRefs(validRecords, prevRefs).records;
      const preservedOther = salesRecords.filter(
        (s) => s.stationId !== targetStationId || !doesRecordMatchFiscalYear(s, selectedFy)
      );
      updated = [...sortSalesRecordsWithReturnChronology(enrichedIncoming), ...preservedOther];
      showToast(`Replaced ${selectedFy} Sales Register with ${validRecords.length} invoice(s).`);
    } else if (mode === 'merge') {
      const merged = mergeStationSalesRecords(salesRecords, validRecords, targetStationId, selectedFy);
      updated = merged.updated;
      if (merged.addedCount === 0 && merged.updatedRefCount > 0) {
        showToast(`Backfilled ${merged.updatedRefCount} Original Invoice Ref(s) onto existing returns.`);
      } else {
        showToast(
          merged.skippedCount > 0
            ? `Added ${merged.addedCount} new voucher(s); skipped ${merged.skippedCount} duplicate(s)${merged.updatedRefCount > 0 ? ` & updated ${merged.updatedRefCount} ref(s)` : ''}.`
            : `Added ${merged.addedCount} new sales invoice(s) in Sales Register.`
        );
      }
    } else {
      const combined = sortSalesRecordsWithReturnChronology([...validRecords, ...salesRecords]);
      updated = enrichSalesReturnOriginalRefs(combined).records;
      showToast(`Recorded ${validRecords.length} sales invoice(s) in Sales Register.`);
    }
    salesMutatedRef.current = true;
    salesRecordsRef.current = updated;
    setSalesRecords(updated);
    saveStoredSales(updated);
    if (
      targetStationId &&
      (mode === 'merge' || mode === 'replace') &&
      validRecords.some((r) => (r.notes || '').toLowerCase().includes('spas'))
    ) {
      setSpasLastSyncTimestamp(targetStationId, selectedFy, Date.now());
      setSyncTimestampTick((t) => t + 1);
    }
  };

  const handleDeleteSalesRecord = (id: string) => {
    const updated = salesRecordsRef.current.filter((s) => s.id !== id);
    salesMutatedRef.current = true;
    salesRecordsRef.current = updated;
    setSalesRecords(updated);
    saveStoredSales(updated);
    showToast('Deleted invoice from Sales Register.');
  };

  const handleClearSalesForStation = () => {
    if (!activeCompany.id) return;
    const updated = salesRecords.filter(
      (s) => s.stationId !== activeCompany.id || !doesRecordMatchFiscalYear(s, selectedFy)
    );
    salesMutatedRef.current = true;
    salesRecordsRef.current = updated;
    setSalesRecords(updated);
    saveStoredSales(updated);
    showToast(`Cleared ${selectedFy} Sales Register for ${activeCompany.name}.`);
  };

  // Purchase Handlers
  const handleAddPurchaseRecords = (
    records: PurchaseRecord[],
    options?: { replaceSynced?: boolean }
  ) => {
    if (options?.replaceSynced && activeCompany.id) {
      const { merged, addedCount, replacedSyncedCount } = reconcileLiveNocPurchaseRecords(
        purchaseRecordsRef.current,
        records,
        activeCompany.id,
        selectedFy
      );
      purchasesMutatedRef.current = true;
      purchaseRecordsRef.current = merged;
      setPurchaseRecords(merged);
      saveStoredPurchases(merged);
      setNocLastSyncTimestamp(activeCompany.id, selectedFy);
      setSyncTimestampTick((t) => t + 1);
      showToast(
        replacedSyncedCount > 0
          ? `Reconciled ${addedCount} verified NOC purchase(s) (replaced ${replacedSyncedCount} previously synced record(s)).`
          : `Synced ${addedCount} verified NOC purchase(s) into Purchase Register.`
      );
      return;
    }

    const { merged, added, skipped } = mergeUniquePurchaseRecords(purchaseRecordsRef.current, records);
    if (added.length > 0) {
      purchasesMutatedRef.current = true;
      purchaseRecordsRef.current = merged;
      setPurchaseRecords(merged);
      saveStoredPurchases(merged);
    }
    if (activeCompany.id && records.some((r) => r.source === 'portal_sync')) {
      setNocLastSyncTimestamp(activeCompany.id, selectedFy);
      setSyncTimestampTick((t) => t + 1);
    }
    showToast(
      skipped.length > 0
        ? added.length > 0
          ? `Committed ${added.length} new purchase record(s); skipped ${skipped.length} duplicate(s).`
          : `All ${skipped.length} purchase transaction(s) already exist in Purchase Register (skipped duplicates).`
        : `Committed ${added.length} NOC chalan(s) to Purchase Register.`
    );
  };

  const handleDeletePurchaseRecord = (id: string) => {
    const updated = purchaseRecordsRef.current.filter((p) => p.id !== id);
    purchasesMutatedRef.current = true;
    purchaseRecordsRef.current = updated;
    setPurchaseRecords(updated);
    saveStoredPurchases(updated);
    showToast('Deleted chalan from Purchase Register.');
  };

  const handleClearPurchasesForStation = () => {
    if (!activeCompany.id) return;
    const updated = purchaseRecordsRef.current.filter(
      (p) => p.stationId !== activeCompany.id || !doesRecordMatchFiscalYear(p, selectedFy)
    );
    purchasesMutatedRef.current = true;
    purchaseRecordsRef.current = updated;
    setPurchaseRecords(updated);
    saveStoredPurchases(updated);
    showToast(`Cleared ${selectedFy} Purchase Register for ${activeCompany.name}.`);
  };

  const handleResetData = () => {
    salesMutatedRef.current = true;
    purchasesMutatedRef.current = true;
    clearAllApplicationData();
    setCompanies([]);
    salesRecordsRef.current = [];
    purchaseRecordsRef.current = [];
    setSalesRecords([]);
    setPurchaseRecords([]);
    setActiveCompanyId('');
    setSyncTimestampTick((t) => t + 1);
    showToast('All registers reset. You can now add your petrol pump and import real data.');
  };

  const handlePullRemoteData = () => {
    const { companies: remoteCompanies, sales: remoteSales } = pullRemotePumpVatStockData();
    salesMutatedRef.current = true;
    salesRecordsRef.current = remoteSales;
    setCompanies(remoteCompanies);
    setSalesRecords(remoteSales);
    setActiveCompanyId('co-1');
    showToast('Successfully pulled 5 petrol pumps with logins and real data from pumpvat-stock.ai.studio!');
  };

  // Refs for fresh state access inside global Chrome extension message listeners
  const companiesRef = useRef(companies);
  const salesRecordsRef = useRef(salesRecords);
  const purchaseRecordsRef = useRef(purchaseRecords);
  const activeCompanyRef = useRef(activeCompany);
  const selectedFyRef = useRef(selectedFy);
  const syncDateRangeRef = useRef(syncDateRange);
  const nocBgSyncInFlightRef = useRef(false);
  const processedCaptureIdsRef = useRef<Set<string>>(new Set());
  const spasSyncAckedRef = useRef(false);
  const extensionInstalledRef = useRef(false);
  const spasSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spasSyncMaxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spasSyncTriggeredAtRef = useRef<number>(0);
  const spasSyncTargetCompanyIdRef = useRef<string>('');
  const salesMutatedRef = useRef(false);
  const purchasesMutatedRef = useRef(false);

  companiesRef.current = companies;
  salesRecordsRef.current = salesRecords;
  purchaseRecordsRef.current = purchaseRecords;
  activeCompanyRef.current = activeCompany;
  selectedFyRef.current = selectedFy;
  syncDateRangeRef.current = syncDateRange;

  // Hydrate full sales & purchase datasets from IndexedDB (survives >5MB localStorage limit)
  useEffect(() => {
    let active = true;
    Promise.all([loadPersistedSalesFromDb(), loadPersistedPurchasesFromDb()]).then(
      ([dbSales, dbPurchases]) => {
        if (!active) return;

        if (dbSales && dbSales.length > 0) {
          if (!salesMutatedRef.current) {
            salesRecordsRef.current = dbSales;
            setSalesRecords(dbSales);
          } else {
            const getSig = (r: SalesRecord) =>
              `${(r.stationId || '').trim()}|${(r.billNo || '').trim().toLowerCase()}|${(r.nepaliDate || r.date || '').trim().replace(/[-/]/g, '.')}|${(r.product || '').trim().toLowerCase()}|${r.isCreditNote ? 'cn' : 'si'}|${Math.round(Math.abs(r.taxableAmount) * 100)}`;
            const seen = new Set(dbSales.map(getSig));
            const extra = salesRecordsRef.current.filter((r) => !seen.has(getSig(r)));
            const combined = sortSalesRecordsWithReturnChronology([...extra, ...dbSales]);
            salesRecordsRef.current = combined;
            setSalesRecords(combined);
            saveStoredSales(combined);
          }
        } else if (salesRecordsRef.current.length > 0) {
          saveStoredSales(salesRecordsRef.current);
        }

        if (dbPurchases && dbPurchases.length > 0) {
          if (!purchasesMutatedRef.current) {
            purchaseRecordsRef.current = dbPurchases;
            setPurchaseRecords(dbPurchases);
          } else {
            const { merged } = mergeUniquePurchaseRecords(dbPurchases, purchaseRecordsRef.current);
            purchaseRecordsRef.current = merged;
            setPurchaseRecords(merged);
            saveStoredPurchases(merged);
          }
        } else if (purchaseRecordsRef.current.length > 0) {
          saveStoredPurchases(purchaseRecordsRef.current);
        }

        setIdbHydrated(true);
      }
    );

    return () => {
      active = false;
    };
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        initialCloudCheckedUidRef.current = null;
        setCloudSyncError(null);
      }
    });
    return () => unsub();
  }, []);

  const handleCloudError = useCallback(
    (err: unknown) => {
      if (err instanceof QuotaExceededSyncError) {
        setCloudQuotaError({ message: err.message, isFreeReadUnits: err.isFreeReadUnits });
        setCloudSyncError(err.message);
        showToast('Firestore daily free quota reached — cloud sync paused; local storage stays active.');
        return;
      }
      const quota = checkQuotaError(err);
      if (quota.isQuota) {
        setCloudQuotaError({ message: quota.message, isFreeReadUnits: quota.isFreeReadUnits });
        setCloudSyncError(quota.message);
        showToast('Firestore daily free quota reached — cloud sync paused; local storage stays active.');
        return;
      }
      const msg = err instanceof Error ? err.message : String(err || 'Cloud sync error');
      setCloudSyncError(msg);
      showToast('Firebase sync encountered an error — open Firebase Backup for details.');
    },
    [showToast]
  );

  const mergeRemoteWorkspaceLocally = useCallback(
    (remoteCompanies: Company[], remoteSales: SalesRecord[], remotePurchases: PurchaseRecord[]) => {
      if (remoteCompanies.length > 0) {
        const mergedCompMap = new Map<string, Company>();
        companiesRef.current.forEach((c) => mergedCompMap.set(c.id, c));
        remoteCompanies.forEach((rc) => {
          if (!mergedCompMap.has(rc.id)) {
            mergedCompMap.set(rc.id, rc);
          } else {
            mergedCompMap.set(rc.id, { ...mergedCompMap.get(rc.id)!, ...rc });
          }
        });
        const mergedCompanies = Array.from(mergedCompMap.values());
        companiesRef.current = mergedCompanies;
        setCompanies(mergedCompanies);
        saveStoredCompanies(mergedCompanies);
        if (!activeCompanyRef.current.id && mergedCompanies[0]?.id) {
          setActiveCompanyId(mergedCompanies[0].id);
          saveActiveStationId(mergedCompanies[0].id);
        }
      }

      if (remoteSales.length > 0) {
        const getSig = (r: SalesRecord) =>
          `${(r.stationId || '').trim()}|${(r.billNo || '').trim().toLowerCase()}|${(r.nepaliDate || r.date || '').trim().replace(/[-/]/g, '.')}|${(r.product || '').trim().toLowerCase()}|${r.isCreditNote ? 'cn' : 'si'}|${Math.round(Math.abs(r.taxableAmount) * 100)}`;
        const seen = new Set(salesRecordsRef.current.map(getSig));
        const newFromCloud = remoteSales.filter((r) => !seen.has(getSig(r)));
        if (newFromCloud.length > 0) {
          const combined = sortSalesRecordsWithReturnChronology([...salesRecordsRef.current, ...newFromCloud]);
          const enriched = enrichSalesReturnOriginalRefs(combined).records;
          salesRecordsRef.current = enriched;
          setSalesRecords(enriched);
          saveStoredSales(enriched);
        }
      }

      if (remotePurchases.length > 0) {
        const { merged, added } = mergeUniquePurchaseRecords(purchaseRecordsRef.current, remotePurchases);
        if (added.length > 0) {
          purchaseRecordsRef.current = merged;
          setPurchaseRecords(merged);
          saveStoredPurchases(merged);
        }
      }
    },
    []
  );

  const handleUploadToFirebase = useCallback(
    async (forceFull = false, silent = false) => {
      if (!firebaseUser || cloudSyncInFlightRef.current) return;
      if (cloudQuotaError && !forceFull) return;

      cloudSyncInFlightRef.current = true;
      setIsCloudSyncing(true);
      setCloudSyncError(null);
      if (forceFull) setCloudQuotaError(null);

      try {
        const result = await uploadWorkspaceToFirestore({
          user: firebaseUser,
          companies: companiesRef.current,
          sales: salesRecordsRef.current,
          purchases: purchaseRecordsRef.current,
          activeStationId: activeCompanyRef.current.id || '',
          activeFy: selectedFyRef.current,
          forceFull,
        });
        setLastUploadResult(result);
        setLastCloudSyncedAt(Date.now());
        if (!silent || result.uploadedChunks > 0 || result.uploadedStations > 0) {
          if (result.uploadedChunks === 0 && result.uploadedStations === 0 && result.deletedChunks === 0) {
            if (!silent) showToast('Firebase database is already up to date (0 writes used).');
          } else {
            showToast(
              `Synced ${result.uploadedChunks} chunk(s) & ${result.uploadedStations} pump(s) to Firebase (${result.skippedUnchangedChunks} unchanged skipped).`
            );
          }
        }
      } catch (err) {
        handleCloudError(err);
      } finally {
        cloudSyncInFlightRef.current = false;
        setIsCloudSyncing(false);
      }
    },
    [firebaseUser, cloudQuotaError, handleCloudError, showToast]
  );

  const handlePullFromFirebase = useCallback(
    async (forcePull = true) => {
      if (!firebaseUser || cloudSyncInFlightRef.current) return;
      cloudSyncInFlightRef.current = true;
      setIsCloudSyncing(true);
      setCloudSyncError(null);

      try {
        const res = await checkAndPullFromFirestore({
          user: firebaseUser,
          localCompanies: companiesRef.current,
          localSales: salesRecordsRef.current,
          localPurchases: purchaseRecordsRef.current,
          forcePull,
        });
        setLastCloudSyncedAt(Date.now());
        if (res.status === 'no_remote_backup') {
          showToast('No cloud backup found yet — click Upload to store your local database in Firebase.');
        } else if (res.status === 'up_to_date') {
          showToast('Local data already matches Firebase cloud backup (1 manifest read used).');
        } else {
          mergeRemoteWorkspaceLocally(res.companies || [], res.sales || [], res.purchases || []);
          showToast(
            `Merged Firebase backup (${(res.sales || []).length} sales, ${(res.purchases || []).length} purchases, ${res.readsUsed} read(s)).`
          );
        }
      } catch (err) {
        handleCloudError(err);
      } finally {
        cloudSyncInFlightRef.current = false;
        setIsCloudSyncing(false);
      }
    },
    [firebaseUser, handleCloudError, mergeRemoteWorkspaceLocally, showToast]
  );

  // Initial quota-safe check/seed once both Firebase Auth and local IndexedDB are ready
  useEffect(() => {
    if (!authReady || !idbHydrated || !firebaseUser) return;
    if (initialCloudCheckedUidRef.current === firebaseUser.uid) return;
    if (cloudQuotaError || cloudSyncInFlightRef.current) return;

    initialCloudCheckedUidRef.current = firebaseUser.uid;
    let cancelled = false;

    const runInitialCloudCheck = async () => {
      cloudSyncInFlightRef.current = true;
      setIsCloudSyncing(true);
      try {
        const res = await checkAndPullFromFirestore({
          user: firebaseUser,
          localCompanies: companiesRef.current,
          localSales: salesRecordsRef.current,
          localPurchases: purchaseRecordsRef.current,
          forcePull: false,
        });
        if (cancelled) return;
        setLastCloudSyncedAt(Date.now());

        if (res.status === 'no_remote_backup') {
          // Seed initial Firebase database from local data once on first sign-in
          const uploadRes = await uploadWorkspaceToFirestore({
            user: firebaseUser,
            companies: companiesRef.current,
            sales: salesRecordsRef.current,
            purchases: purchaseRecordsRef.current,
            activeStationId: activeCompanyRef.current.id || '',
            activeFy: selectedFyRef.current,
            forceFull: false,
          });
          if (!cancelled) {
            setLastUploadResult(uploadRes);
            showToast(
              `Uploaded initial database to Firebase (${uploadRes.totalChunks} quota-safe chunk(s)).`
            );
          }
        } else if (res.status === 'pulled') {
          mergeRemoteWorkspaceLocally(res.companies || [], res.sales || [], res.purchases || []);
        }
      } catch (err) {
        if (!cancelled) handleCloudError(err);
      } finally {
        cloudSyncInFlightRef.current = false;
        if (!cancelled) setIsCloudSyncing(false);
      }
    };

    void runInitialCloudCheck();
    return () => {
      cancelled = true;
    };
  }, [authReady, idbHydrated, firebaseUser, cloudQuotaError, handleCloudError, mergeRemoteWorkspaceLocally, showToast]);

  const cloudPlanSummary = useMemo(
    () => previewCloudSyncPlan(firebaseUser?.uid, companies, salesRecords, purchaseRecords),
    [firebaseUser?.uid, companies, salesRecords, purchaseRecords]
  );

  // Debounced background delta-upload (writes ONLY modified chunks, 0 writes if unchanged)
  useEffect(() => {
    if (!authReady || !idbHydrated || !firebaseUser || !autoSyncEnabled || cloudQuotaError) return;
    if (initialCloudCheckedUidRef.current !== firebaseUser.uid) return;
    if (cloudPlanSummary.estimatedDirtyWrites === 0) return;

    const timer = setTimeout(() => {
      void handleUploadToFirebase(false, true);
    }, 5000);

    return () => clearTimeout(timer);
  }, [
    authReady,
    idbHydrated,
    firebaseUser,
    autoSyncEnabled,
    cloudQuotaError,
    cloudPlanSummary.estimatedDirtyWrites,
    cloudPlanSummary.globalHash,
    handleUploadToFirebase,
  ]);

  const handleFirebaseSignIn = async () => {
    try {
      setCloudSyncError(null);
      await signInWithGoogle();
      showToast('Signed in with Google. Checking Firebase database...');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCloudSyncError(msg);
      showToast('Google Sign-In was cancelled or failed.');
    }
  };

  const handleFirebaseSignOut = async () => {
    try {
      await signOutFirebase();
      setLastUploadResult(null);
      setCloudSyncError(null);
      showToast('Signed out from Firebase.');
    } catch (err) {
      handleCloudError(err);
    }
  };

  const buildSpasSyncConfig = useCallback(
    (range: { startAd: string; endAd: string }, fy: string) => {
      const fyBounds = getFiscalYearAdBounds(fy);
      const startAd = range.startAd || fyBounds.startAd;
      const rawEnd = range.endAd || fyBounds.endAd;
      const endAd = rawEnd >= startAd ? rawEnd : startAd;
      const startBs = mapAdDateToBs(startAd);
      const endBs = mapAdDateToBs(endAd);
      const startBsYear = parseFiscalYearStartBsYear(fy) || 2083;
      const isFullFySync =
        startAd <= fyBounds.startAd && (endAd >= fyBounds.endAd || endAd >= fyBounds.adEndFull);
      const nextSuffix = String((startBsYear + 1) % 1000).padStart(3, '0');
      const monthName = isFullFySync
        ? `Full FY ${startBsYear}-${nextSuffix}`
        : startBs.bsMonthFormatted === endBs.bsMonthFormatted
        ? startBs.monthName
        : `${startBs.bsDate} → ${endBs.bsDate}`;

      return {
        fiscalYear: fy,
        startBsYear,
        startAd,
        endAd,
        adEndFull: endAd,
        bsStart: startBs.bsDate,
        bsEnd: endBs.bsDate,
        monthName,
        isFullFySync,
      };
    },
    []
  );

  const handleSpasCapturedPayload = useCallback((rawPayload: any) => {
    if (!rawPayload || typeof rawPayload !== 'object') return;
    const captureId = String(rawPayload.captureId || '');
    if (captureId && processedCaptureIdsRef.current.has(captureId)) return;

    setIsSyncingSpas(false);
    if (spasSyncMaxTimerRef.current) {
      clearTimeout(spasSyncMaxTimerRef.current);
      spasSyncMaxTimerRef.current = null;
    }

    const currentCompanies = companiesRef.current;
    const fallbackComp = activeCompanyRef.current;
    const fy = selectedFyRef.current;

    const fileName = String(rawPayload.fileName || 'SalesVatRegister.xls');
    const sourceUrl = String(rawPayload.sourceUrl || '');
    const hintCompanyName = String(rawPayload.hintCompanyName || rawPayload.companyName || rawPayload.pageTitle || '');
    const hintPan = String(rawPayload.hintPan || rawPayload.pan || '');

    let bytes: Uint8Array | undefined;
    try {
      if (rawPayload.bytes instanceof Uint8Array) {
        bytes = rawPayload.bytes;
      } else if (Array.isArray(rawPayload.bytes)) {
        bytes = new Uint8Array(rawPayload.bytes);
      } else if (typeof rawPayload.dataUrl === 'string' && rawPayload.dataUrl.length > 0) {
        bytes = base64ToUint8Array(rawPayload.dataUrl);
      } else if (typeof rawPayload.base64Data === 'string' && rawPayload.base64Data.length > 0) {
        bytes = base64ToUint8Array(rawPayload.base64Data);
      } else if (typeof rawPayload.base64 === 'string' && rawPayload.base64.length > 0) {
        bytes = base64ToUint8Array(rawPayload.base64);
      }
    } catch {
      bytes = undefined;
    }

    const explicitMatch = matchCompanyForSpasDownload({
      fileName,
      sourceUrl,
      bytes,
      hintCompanyName,
      hintPan,
      companies: currentCompanies,
    });

    // Deterministic company identification: require explicit match from SPAS URL/PAN/name when sourceUrl exists;
    // only use active station if watching a local folder without sourceUrl or only 1 pump exists.
    const matchedCompany =
      explicitMatch ||
      (!sourceUrl && fallbackComp.id ? fallbackComp : currentCompanies.length === 1 ? currentCompanies[0] : undefined);

    if (captureId) {
      processedCaptureIdsRef.current.add(captureId);
      window.postMessage({ type: 'AUTOVAT_SPAS_ACK', captureId }, '*');
    }

    if (!matchedCompany || !matchedCompany.id) {
      const targetCompId = fallbackComp.id || '';
      setCurrentTab('sales');
      setPendingSpasReview({
        fileName,
        sourceUrl,
        matchedCompanyId: targetCompId,
        records: [],
        error:
          currentCompanies.length === 0
            ? `Captured "${fileName}", but no petrol pump company is configured yet.`
            : `Captured "${fileName}" from ${sourceUrl || 'SPAS'}, but could not verify its registered petrol pump. Save the matching SPAS URL or PAN in Settings first.`,
      });
      setIsImportSalesOpen(true);
      showToast(`Could not match "${fileName}" to a registered petrol pump.`);
      return;
    }

    let parsedRecords: SalesRecord[] = [];
    let parseDiagnostics: SalesParseDiagnostics | undefined;
    const rawReturnRefMap =
      rawPayload.returnRefMap && typeof rawPayload.returnRefMap === 'object'
        ? (rawPayload.returnRefMap as Record<string, string>)
        : undefined;
    if (bytes && bytes.length > 0) {
      const parsed = parseSalesSpreadsheetBytes(
        bytes,
        fileName,
        matchedCompany.id,
        fy,
        'Auto-captured from SPAS'
      );
      parsedRecords = enrichSalesReturnOriginalRefs(parsed.records, rawReturnRefMap).records;
      parseDiagnostics = parsed.diagnostics;
    } else if (typeof rawPayload.text === 'string' && rawPayload.text.trim()) {
      const parsed = parseCopiedSalesTableText(rawPayload.text, matchedCompany.id, fy);
      parsedRecords = enrichSalesReturnOriginalRefs(parsed.records, rawReturnRefMap).records;
      parseDiagnostics = parsed.diagnostics;
    } else if (Array.isArray(rawPayload.records) && rawPayload.records.length > 0) {
      parsedRecords = enrichSalesReturnOriginalRefs(
        rawPayload.records.map((r: SalesRecord) => ({
          ...r,
          stationId: matchedCompany.id,
          fiscalYear: r.fiscalYear || fy,
        })),
        rawReturnRefMap
      ).records;
    }

    const isFromSyncButton =
      spasSyncTriggeredAtRef.current > 0 && Date.now() - spasSyncTriggeredAtRef.current < 180000;
    const expectedCompanyId = isFromSyncButton ? spasSyncTargetCompanyIdRef.current : '';
    spasSyncTriggeredAtRef.current = 0;
    spasSyncTargetCompanyIdRef.current = '';

    if (expectedCompanyId && matchedCompany.id !== expectedCompanyId) {
      const expectedComp = currentCompanies.find((c) => c.id === expectedCompanyId);
      setCurrentTab('sales');
      setPendingSpasReview({
        fileName,
        sourceUrl,
        matchedCompanyId: expectedCompanyId,
        records: [],
        error: `Blocked "${fileName}": you clicked Sync SPAS for ${expectedComp?.name || 'the selected pump'}, but this file belongs to ${matchedCompany.name}. Make sure SPAS logs into ${expectedComp?.name || 'the selected pump'} and update/reload Extension v2.2.9 in Settings.`,
      });
      setIsImportSalesOpen(true);
      showToast(`Wrong station captured (${matchedCompany.name} instead of ${expectedComp?.name || 'selected pump'}).`);
      return;
    }

    setActiveCompanyId(matchedCompany.id);
    saveActiveStationId(matchedCompany.id);
    setCurrentTab('sales');

    if (parsedRecords.length === 0) {
      setPendingSpasReview({
        fileName,
        sourceUrl,
        matchedCompanyId: matchedCompany.id,
        records: [],
        diagnostics: parseDiagnostics,
        error: `Captured "${fileName}" for ${matchedCompany.name}, but no valid sales invoice rows were detected inside this file.`,
      });
      setIsImportSalesOpen(true);
      showToast(`Captured ${fileName}, but no valid invoice rows were found.`);
      return;
    }

    const fyValidation = validateSalesRecordsFiscalYear(parsedRecords, fy);
    if (fyValidation.validRecords.length === 0) {
      setPendingSpasReview({
        fileName,
        sourceUrl,
        matchedCompanyId: matchedCompany.id,
        records: [],
        diagnostics: parseDiagnostics,
        error: fyValidation.errorMessage,
      });
      setIsImportSalesOpen(true);
      showToast(`Blocked ${fileName}: Fiscal Year mismatch with ${fy}.`);
      return;
    }

    let finalRecords = fyValidation.validRecords;
    let reviewWarning = fyValidation.errorMessage;
    if (isFromSyncButton) {
      const syncBounds = buildSpasSyncConfig(syncDateRangeRef.current, fy);
      const inRangeRecords = fyValidation.validRecords.filter((r) => {
        const dual = formatRegisterDualDates(r.nepaliDate, r.date);
        if (dual.ad) {
          return dual.ad >= syncBounds.startAd && dual.ad <= syncBounds.endAd;
        }
        if (dual.bs) {
          return dual.bs >= syncBounds.bsStart && dual.bs <= syncBounds.bsEnd;
        }
        return true;
      });
      if (inRangeRecords.length === 0) {
        setPendingSpasReview({
          fileName,
          sourceUrl,
          matchedCompanyId: matchedCompany.id,
          records: [],
          diagnostics: parseDiagnostics,
          error: `No vouchers found for the selected date range (${syncBounds.bsStart} → ${syncBounds.bsEnd} / ${syncBounds.startAd} → ${syncBounds.endAd}) inside "${fileName}".`,
        });
        setIsImportSalesOpen(true);
        showToast(`No vouchers found in ${fileName} for ${syncBounds.startAd} → ${syncBounds.endAd}.`);
        return;
      }
      if (inRangeRecords.length < fyValidation.validRecords.length) {
        const skippedOutOfRange = fyValidation.validRecords.length - inRangeRecords.length;
        const rangeMsg = `Scoped to selected range (${syncBounds.bsStart} → ${syncBounds.bsEnd}); skipped ${skippedOutOfRange} out-of-range row(s).`;
        reviewWarning = reviewWarning ? `${reviewWarning} ${rangeMsg}` : rangeMsg;
      }
      finalRecords = inRangeRecords;
    }

    const merged = mergeStationSalesRecords(
      salesRecordsRef.current,
      finalRecords,
      matchedCompany.id,
      fy
    );
    salesMutatedRef.current = true;
    salesRecordsRef.current = merged.updated;
    setSalesRecords(merged.updated);
    saveStoredSales(merged.updated);
    setSpasLastSyncTimestamp(matchedCompany.id, fy, Date.now());
    setSyncTimestampTick((t) => t + 1);
    setPendingSpasReview(null);
    setIsImportSalesOpen(false);

    if (merged.addedCount > 0) {
      showToast(
        `Auto-uploaded ${merged.addedCount} new voucher(s) into ${matchedCompany.name}${merged.skippedCount > 0 ? ` (${merged.skippedCount} already in register)` : ''}.`
      );
    } else if (merged.updatedRefCount > 0) {
      showToast(
        `Synced ${matchedCompany.name}: backfilled ${merged.updatedRefCount} Original Invoice Ref(s).`
      );
    } else {
      showToast(
        `Synced ${matchedCompany.name}: all ${finalRecords.length} voucher(s) are already up to date.`
      );
    }
  }, [buildSpasSyncConfig, mergeStationSalesRecords, showToast]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'AUTOVAT_EXTENSION_HELLO') {
        extensionInstalledRef.current = true;
        return;
      }
      if (data.type === 'AUTOVAT_SYNC_ACK') {
        spasSyncAckedRef.current = true;
        if (spasSyncTimeoutRef.current) {
          clearTimeout(spasSyncTimeoutRef.current);
          spasSyncTimeoutRef.current = null;
        }
        const fy = selectedFyRef.current;
        const syncBounds = buildSpasSyncConfig(syncDateRangeRef.current, fy);
        showToast(
          `Opening SPAS (${syncBounds.bsStart} → ${syncBounds.bsEnd} / ${syncBounds.startAd} → ${syncBounds.endAd}) & auto-downloading Itemwise Register...`
        );
        return;
      }
      if (data.type === 'AUTOVAT_SYNC_ERROR') {
        spasSyncAckedRef.current = false;
        setIsSyncingSpas(false);
        spasSyncTriggeredAtRef.current = 0;
        spasSyncTargetCompanyIdRef.current = '';
        if (spasSyncTimeoutRef.current) {
          clearTimeout(spasSyncTimeoutRef.current);
          spasSyncTimeoutRef.current = null;
        }
        showToast('Chrome Extension was updated — refresh this AutoVAT page (F5) once, then click Sync SPAS.');
        return;
      }
      if (data.type === 'AUTOVAT_RETURN_REFS_RESULT' && data.refMap && typeof data.refMap === 'object') {
        const refMap = data.refMap as Record<string, string>;
        if (Object.keys(refMap).length > 0) {
          const { records: enriched, updatedCount } = enrichSalesReturnOriginalRefs(salesRecordsRef.current, refMap);
          if (updatedCount > 0) {
            setSalesRecords(enriched);
            saveStoredSales(enriched);
            showToast(`Refetched ${updatedCount} Original Invoice Ref(s) from SPAS.`);
          }
        }
        return;
      }
      if (
        data.type === 'AUTOVAT_SPAS_DOWNLOAD' ||
        data.type === 'SPAS_FILE_CAPTURED' ||
        data.type === 'SPAS_DOWNLOAD_CAPTURED' ||
        data.type === 'SPAS_SALES_SYNC'
      ) {
        handleSpasCapturedPayload(data.payload || data);
      }
    };

    const onCustomEvent = (ev: Event) => {
      const ce = ev as CustomEvent;
      if (ce.detail) {
        handleSpasCapturedPayload(ce.detail);
      }
    };

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel('autovat_spas_sync');
        bc.onmessage = (ev) => {
          if (ev.data) handleSpasCapturedPayload(ev.data.payload || ev.data);
        };
      }
    } catch {
      bc = null;
    }

    window.addEventListener('message', onMessage);
    window.addEventListener('autovat-spas-download', onCustomEvent);
    window.addEventListener('spas-download-captured', onCustomEvent);

    // Notify Chrome extension bridge that this tab is ready and share sync date bounds + credentials
    const getActiveSyncBounds = () => buildSpasSyncConfig(syncDateRangeRef.current, selectedFyRef.current);
    const buildCredentialsPayload = () => ({
      activeCompanyId: activeCompanyRef.current.id,
      stations: companies.map((c) => ({
        companyId: c.id,
        companyName: c.name,
        targetUrl: c.softwareHostUrl || '',
        username: c.softwareUsername || '',
        password: c.softwarePassword || '',
      })),
    });
    window.postMessage({ type: 'AUTOVAT_FY_CONFIG', config: getActiveSyncBounds() }, '*');
    window.postMessage({ type: 'AUTOVAT_SAVE_CREDENTIALS', payload: buildCredentialsPayload() }, '*');
    window.postMessage({ type: 'AUTOVAT_APP_READY' }, '*');
    const readyTimer = setTimeout(() => {
      window.postMessage({ type: 'AUTOVAT_FY_CONFIG', config: getActiveSyncBounds() }, '*');
      window.postMessage({ type: 'AUTOVAT_SAVE_CREDENTIALS', payload: buildCredentialsPayload() }, '*');
      window.postMessage({ type: 'AUTOVAT_APP_READY' }, '*');
    }, 1000);

    return () => {
      clearTimeout(readyTimer);
      if (spasSyncTimeoutRef.current) clearTimeout(spasSyncTimeoutRef.current);
      if (spasSyncMaxTimerRef.current) clearTimeout(spasSyncMaxTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('autovat-spas-download', onCustomEvent);
      window.removeEventListener('spas-download-captured', onCustomEvent);
      if (bc) bc.close();
    };
  }, [handleSpasCapturedPayload, showToast, buildSpasSyncConfig]);

  // Keep Chrome extension synced with selected date bounds whenever Fiscal Year or Date Range changes
  useEffect(() => {
    const bounds = buildSpasSyncConfig(syncDateRange, selectedFy);
    window.postMessage({ type: 'AUTOVAT_FY_CONFIG', config: bounds }, '*');
  }, [selectedFy, syncDateRange, buildSpasSyncConfig]);

  // Keep Chrome extension synced with SPAS login credentials whenever stations or active station change
  useEffect(() => {
    window.postMessage(
      {
        type: 'AUTOVAT_SAVE_CREDENTIALS',
        payload: {
          activeCompanyId,
          stations: companies.map((c) => ({
            companyId: c.id,
            companyName: c.name,
            targetUrl: c.softwareHostUrl || '',
            username: c.softwareUsername || '',
            password: c.softwarePassword || '',
          })),
        },
      },
      '*'
    );
  }, [companies, activeCompanyId]);

  // Hourly background NOC Portal sync (runs at most once per hour per station/FY, or whenever user requests manually)
  useEffect(() => {
    if (!activeCompany.id || !activeCompany.portalUsername || !activeCompany.portalPassword) {
      return;
    }

    let cancelled = false;

    const runScheduledBackgroundNocSync = async () => {
      if (cancelled || nocBgSyncInFlightRef.current) return;
      const comp = activeCompanyRef.current;
      const fy = selectedFyRef.current;
      if (!comp.id || !comp.portalUsername || !comp.portalPassword) return;

      const lastSyncedAt = getNocLastSyncTimestamp(comp.id, fy);
      if (Date.now() - lastSyncedAt < NOC_BACKGROUND_SYNC_INTERVAL_MS) {
        return;
      }

      nocBgSyncInFlightRef.current = true;
      try {
        const result = await fetchLiveNocPortalSync(
          comp,
          fy,
          comp.depot || 'Bagmati Provincial Office (Thankot)',
          {
            scope: 'full_fy',
            portalUsername: comp.portalUsername,
            portalPassword: comp.portalPassword,
          }
        );

        if (cancelled || !result.records || result.records.length === 0) return;

        // Re-check active company/FY didn't switch mid-flight before reconciling
        const currentComp = activeCompanyRef.current;
        const currentFy = selectedFyRef.current;
        if (currentComp.id !== comp.id || currentFy !== fy) return;

        const preview = reconcileLiveNocPurchaseRecords(
          purchaseRecordsRef.current,
          result.records,
          comp.id,
          fy
        );
        const netDelta = preview.addedCount - preview.replacedSyncedCount;

        purchasesMutatedRef.current = true;
        setPurchaseRecords((prev) => {
          const { merged } = reconcileLiveNocPurchaseRecords(
            prev,
            result.records,
            comp.id,
            fy
          );
          purchaseRecordsRef.current = merged;
          saveStoredPurchases(merged);
          return merged;
        });

        setNocLastSyncTimestamp(comp.id, fy, Date.now());
        setSyncTimestampTick((t) => t + 1);

        if (netDelta > 0) {
          showToast(`Hourly NOC sync updated ${result.records.length} purchase invoice(s) (+${netDelta} new).`);
        }
      } catch {
        // Silent in background if portal/network is temporarily unavailable; user can still click Sync NOC anytime
      } finally {
        nocBgSyncInFlightRef.current = false;
      }
    };

    const startupTimer = setTimeout(runScheduledBackgroundNocSync, 1500);
    const intervalTimer = setInterval(runScheduledBackgroundNocSync, 60 * 1000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        runScheduledBackgroundNocSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      clearTimeout(startupTimer);
      clearInterval(intervalTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeCompany.id, activeCompany.portalUsername, activeCompany.portalPassword, selectedFy, showToast]);

  const handleSyncSpasItemwise = () => {
    if (!activeCompany.id || !activeCompany.softwareHostUrl) {
      showToast("Configure this pump's SPAS portal URL in Settings first.");
      setIsSettingsOpen(true);
      return;
    }
    spasSyncAckedRef.current = false;
    spasSyncTriggeredAtRef.current = Date.now();
    spasSyncTargetCompanyIdRef.current = activeCompany.id;
    if (spasSyncTimeoutRef.current) clearTimeout(spasSyncTimeoutRef.current);
    if (spasSyncMaxTimerRef.current) clearTimeout(spasSyncMaxTimerRef.current);

    const syncBounds = buildSpasSyncConfig(syncDateRangeRef.current, selectedFy);
    setIsSyncingSpas(true);
    showToast(`Starting SPAS sync (${syncBounds.bsStart} → ${syncBounds.bsEnd} / ${syncBounds.startAd} → ${syncBounds.endAd})...`);

    window.postMessage(
      {
        type: 'AUTOVAT_START_SPAS_SYNC',
        payload: {
          targetUrl: activeCompany.softwareHostUrl,
          username: activeCompany.softwareUsername || '',
          password: activeCompany.softwarePassword || '',
          companyId: activeCompany.id,
          companyName: activeCompany.name,
          fyConfig: syncBounds,
        },
      },
      '*'
    );

    spasSyncTimeoutRef.current = setTimeout(() => {
      if (!spasSyncAckedRef.current) {
        setIsSyncingSpas(false);
        spasSyncTriggeredAtRef.current = 0;
        spasSyncTargetCompanyIdRef.current = '';
        showToast(
          extensionInstalledRef.current
            ? 'Extension was reloaded — press F5 to refresh this AutoVAT page once, then click Sync SPAS.'
            : 'SPAS extension not detected on this tab. Open Settings to install/reload Extension v2.2.9, then refresh this page (F5).'
        );
      }
    }, 4000);

    spasSyncMaxTimerRef.current = setTimeout(() => {
      setIsSyncingSpas(false);
    }, 35000);
  };

  const handleRefetchReturnOriginalRefs = () => {
    const { records: enriched, updatedCount } = enrichSalesReturnOriginalRefs(salesRecordsRef.current);
    if (updatedCount > 0) {
      setSalesRecords(enriched);
      saveStoredSales(enriched);
      showToast(`Refetched ${updatedCount} Original Invoice (Ref) number(s) onto Sales Returns.`);
    } else {
      const remainingMissing = currentSales.filter(
        (r) =>
          (r.isCreditNote || r.taxableAmount < 0) &&
          (!r.originalInvoiceRef || r.originalInvoiceRef.trim() === '' || r.originalInvoiceRef.trim() === '-')
      ).length;
      if (remainingMissing === 0) {
        showToast('All Sales Return Original Invoice (Ref) numbers are already populated.');
      } else {
        showToast('Checking open SPAS tab for missing Ref numbers (or merge SPAS Excel export to backfill).');
      }
    }
    window.postMessage(
      {
        type: 'AUTOVAT_FETCH_RETURN_REFS',
        payload: {
          targetUrl: activeCompany.softwareHostUrl || '',
          companyId: activeCompany.id,
        },
      },
      '*'
    );
  };

  // Canvas background matching the subtle blue-grey theme in the screenshots
  const canvasBgClass =
    theme === 'dark'
      ? 'bg-[#060d17] text-slate-100'
      : theme === 'grey-light'
      ? 'bg-[#f4f4f5] text-slate-900'
      : 'bg-[#f1f5f9] text-slate-900';

  return (
    <div className={`min-h-screen ${canvasBgClass} font-sans flex flex-col transition-colors duration-150`}>
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-5 right-20 z-50 bg-white dark:bg-slate-900 border border-slate-300 dark:border-amber-500/50 shadow-xl rounded-xl px-4 py-3 text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2.5 animate-in fade-in slide-in-from-bottom-3 duration-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-amber-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Header from Screenshot 1 */}
      <TopHeader
        companies={companies}
        activeCompany={activeCompany}
        onSelectCompany={handleSelectCompany}
        selectedFy={selectedFy}
        onSelectFy={handleSelectFy}
        onOpenSettings={() => setIsSettingsOpen(true)}
        firebaseEmail={firebaseUser?.email || null}
        isCloudSyncing={isCloudSyncing}
        isCloudQuotaPaused={Boolean(cloudQuotaError)}
        pendingCloudWrites={cloudPlanSummary.estimatedDirtyWrites}
        onOpenCloudSync={() => setIsCloudSyncOpen(true)}
      />

      {/* Sub-bar / Workspace container */}
      <div className="max-w-[1600px] mx-auto p-4 sm:p-6 w-full flex-1 space-y-4">
        {/* Onboarding Banner if no companies configured */}
        {companies.length === 0 && (
          <div className="bg-white dark:bg-slate-900 border-2 border-dashed border-indigo-200 dark:border-indigo-900/60 rounded-3xl p-6 sm:p-8 text-center shadow-xs">
            <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-3">
              <Building2 className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-black text-slate-900 dark:text-white">
              Welcome to AutoVAT Nepal
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto mt-1 mb-5 leading-relaxed">
              Clean state ready for your real data. Add your Petrol Pump dealership with its PAN, NOC dealer code, and initial tank opening stock to record fuel deliveries, sales invoices, VAT reconciliation, and IRD compliance.
            </p>
            <button
              onClick={() => {
                setEditingStation(null);
                setIsAddStationOpen(true);
              }}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition shadow-xs inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>+ Add Your Petrol Pump Dealership</span>
            </button>
          </div>
        )}

        {/* Navigation Bar matching screenshot white rounded container */}
        <NavBar
          currentTab={currentTab}
          onChangeTab={(tab) => setCurrentTab(tab)}
          onOpenDashboard={() => setCurrentTab('dashboard')}
        />

        {/* Tab Views */}
        {currentTab === 'sales' && (
          <SalesRegisterView
            company={activeCompany}
            records={currentSales}
            fiscalYear={selectedFy}
            dateRange={syncDateRange}
            onDateRangeChange={setSyncDateRange}
            onResetDateRange={handleResetSyncDateRange}
            onOpenManualEntry={() => {
              setManualSalesDefaultReturn(false);
              setIsManualSalesOpen(true);
            }}
            onOpenImportModal={() => setIsImportSalesOpen(true)}
            onSyncSpasItemwise={handleSyncSpasItemwise}
            isSyncingSpas={isSyncingSpas}
            lastSyncedAt={syncTimestampTick >= 0 ? getSpasLastSyncTimestamp(activeCompany.id, selectedFy) : 0}
            onDeleteRecord={handleDeleteSalesRecord}
            onClearAll={handleClearSalesForStation}
          />
        )}

        {currentTab === 'purchases' && (
          <PurchaseRegisterView
            company={activeCompany}
            records={currentPurchases}
            fiscalYear={selectedFy}
            dateRange={syncDateRange}
            onDateRangeChange={setSyncDateRange}
            onResetDateRange={handleResetSyncDateRange}
            onOpenNocSync={() => setIsNocSyncOpen(true)}
            onOpenManualEntry={() => setIsManualPurchaseOpen(true)}
            onOpenImportModal={() => setIsImportPurchasesOpen(true)}
            lastSyncedAt={syncTimestampTick >= 0 ? getNocLastSyncTimestamp(activeCompany.id, selectedFy) : 0}
            onDeleteRecord={handleDeletePurchaseRecord}
            onClearAll={handleClearPurchasesForStation}
          />
        )}

        {currentTab === 'returns' && (
          <ReturnRegisterView
            company={activeCompany}
            sales={currentSales}
            purchases={currentPurchases}
            fiscalYear={selectedFy}
            onOpenManualEntry={() => {
              setManualSalesDefaultReturn(true);
              setIsManualSalesOpen(true);
            }}
            onOpenImportModal={() => setIsImportSalesOpen(true)}
            onRestoreReturns={(recs) => handleAddSalesRecords(recs, 'merge')}
            onRefetchOriginalRefs={handleRefetchReturnOriginalRefs}
          />
        )}

        {currentTab === 'vat-stock' && (
          <VatStockRegisterView
            company={activeCompany}
            sales={currentSales}
            purchases={currentPurchases}
            fiscalYear={selectedFy}
            onUpdateCompanyOpeningStock={(ms, hsd) => {
              if (activeCompany.id) {
                handleSaveCompany({
                  ...activeCompany,
                  msOpeningStockL: ms,
                  hsdOpeningStockL: hsd,
                });
              }
            }}
          />
        )}

        {currentTab === 'vat-summary' && (
          <VatSummaryMonthlyView
            company={activeCompany}
            sales={currentSales}
            purchases={currentPurchases}
            fiscalYear={selectedFy}
          />
        )}

        {currentTab === 'above-1l' && (
          <AboveOneLakhView
            company={activeCompany}
            sales={currentSales}
            purchases={currentPurchases}
            fiscalYear={selectedFy}
          />
        )}

        {currentTab === 'dashboard' && (
          <StationsView
            companies={companies}
            activeCompanyId={activeCompany.id}
            onSelectCompany={(id) => {
              handleSelectCompany(id);
              setCurrentTab('sales');
            }}
            onEditCompany={(comp) => {
              setEditingStation(comp);
              setIsAddStationOpen(true);
            }}
            onOpenAddCompany={() => {
              setEditingStation(null);
              setIsAddStationOpen(true);
            }}
            onPullRemotePumps={handlePullRemoteData}
            sales={fySales}
            purchases={fyPurchases}
          />
        )}
      </div>

      {/* Floating Action Button (Settings Gear from all screenshots) */}
      <button
        onClick={() => setIsSettingsOpen(true)}
        title="Settings, Theme & IRD Norms"
        className="fixed bottom-6 right-6 z-40 bg-[#0c1523] hover:bg-[#132238] text-white p-3.5 rounded-full shadow-2xl border border-slate-700/80 transition-transform hover:scale-105 active:scale-95 flex items-center justify-center cursor-pointer"
      >
        <Settings className="w-5 h-5 text-slate-200" />
      </button>

      {/* Modals */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        theme={theme}
        onChangeTheme={(newTheme) => {
          setTheme(newTheme);
          showToast(`Theme switched to ${newTheme === 'blue-light' ? 'Subtle Blue-Grey' : newTheme === 'grey-light' ? 'Grey & White' : 'Dark Slate'}`);
        }}
        companies={companies}
        activeCompany={activeCompany}
        onSelectCompany={handleSelectCompany}
        onOpenAddStation={() => {
          setEditingStation(null);
          setIsAddStationOpen(true);
        }}
        onEditStation={(comp) => {
          setEditingStation(comp);
          setIsAddStationOpen(true);
        }}
        onSaveStation={handleSaveCompany}
        onOpenSalesImport={() => {
          setIsSettingsOpen(false);
          setCurrentTab('sales');
          setIsImportSalesOpen(true);
        }}
        onOpenCalendarModal={() => setIsGlobalCalendarOpen(true)}
        onPullRemotePumps={handlePullRemoteData}
        onOpenCloudSync={() => setIsCloudSyncOpen(true)}
        firebaseEmail={firebaseUser?.email || null}
        onResetData={handleResetData}
      />

      <AddStationModal
        isOpen={isAddStationOpen}
        onClose={() => setIsAddStationOpen(false)}
        onSave={handleSaveCompany}
        onDelete={handleDeleteCompany}
        initialStation={editingStation}
      />

      <NocPortalSyncModal
        isOpen={isNocSyncOpen}
        onClose={() => setIsNocSyncOpen(false)}
        activeCompany={activeCompany}
        fiscalYear={selectedFy}
        dateRange={syncDateRange}
        existingRecords={currentPurchases}
        onSyncComplete={handleAddPurchaseRecords}
      />

      <ImportSalesModal
        isOpen={isImportSalesOpen}
        onClose={() => {
          setIsImportSalesOpen(false);
          setPendingSpasReview(null);
        }}
        activeCompany={activeCompany}
        fiscalYear={selectedFy}
        existingRecords={currentSales}
        onImportSuccess={handleAddSalesRecords}
        pendingSpasReview={pendingSpasReview}
        onClearPendingReview={() => setPendingSpasReview(null)}
        onSyncSpasItemwise={handleSyncSpasItemwise}
        isSyncingSpas={isSyncingSpas}
      />

      <ImportPurchasesModal
        isOpen={isImportPurchasesOpen}
        onClose={() => setIsImportPurchasesOpen(false)}
        activeCompany={activeCompany}
        fiscalYear={selectedFy}
        existingRecords={currentPurchases}
        onImportSuccess={handleAddPurchaseRecords}
      />

      <ManualSalesModal
        isOpen={isManualSalesOpen}
        onClose={() => setIsManualSalesOpen(false)}
        activeCompany={activeCompany}
        fiscalYear={selectedFy}
        defaultIsCreditNote={manualSalesDefaultReturn}
        onSave={(rec) => handleAddSalesRecords([rec])}
      />

      <ManualPurchaseModal
        isOpen={isManualPurchaseOpen}
        onClose={() => setIsManualPurchaseOpen(false)}
        activeCompany={activeCompany}
        fiscalYear={selectedFy}
        onSave={(rec) => handleAddPurchaseRecords([rec])}
      />

      <NepalCalendarModal
        isOpen={isGlobalCalendarOpen}
        onClose={() => setIsGlobalCalendarOpen(false)}
      />

      <FirebaseSyncModal
        isOpen={isCloudSyncOpen}
        onClose={() => setIsCloudSyncOpen(false)}
        user={firebaseUser}
        authReady={authReady}
        isSyncing={isCloudSyncing}
        autoSyncEnabled={autoSyncEnabled}
        onToggleAutoSync={(enabled) => {
          setAutoSyncEnabled(enabled);
          localStorage.setItem('autovat_firebase_autosync', enabled ? '1' : '0');
        }}
        planSummary={cloudPlanSummary}
        lastUploadResult={lastUploadResult}
        lastSyncedAt={lastCloudSyncedAt}
        quotaError={cloudQuotaError}
        syncError={cloudSyncError}
        onSignIn={handleFirebaseSignIn}
        onSignOut={handleFirebaseSignOut}
        onUploadNow={(forceFull) => void handleUploadToFirebase(Boolean(forceFull), false)}
        onPullFromCloud={() => void handlePullFromFirebase(true)}
      />

      {/* Clean quiet footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-6 py-4 text-center text-xs text-slate-500 transition-colors">
        <div className="max-w-[1600px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>AutoVAT Nepal · Nepal Oil Corporation Dealership Fuel Stock & VAT Automation</span>
          <span>Inland Revenue Department (IRD) 13% VAT & NOC Shortage Norms (MS 0.88% / HSD 0.605%)</span>
        </div>
      </footer>
    </div>
  );
}
