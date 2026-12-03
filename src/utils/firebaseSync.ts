import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  WriteBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import { Company, PurchaseRecord, SalesRecord } from '../types';
import { mapAdDateToBs } from './nepalCalendar';

const MAX_RECORDS_PER_CHUNK = 200;
const MAX_CHUNKS_TRACKED = 500;
const MAX_BATCH_OPS = 350;
const SYNC_CACHE_PREFIX = 'autovat_fb_sync_cache_v1_';

export interface SyncCacheState {
  globalHash: string;
  stationHashes: Record<string, string>;
  chunkHashes: Record<string, string>;
  remoteChunkIds: string[];
  hasProfile: boolean;
  hasManifest: boolean;
  lastSyncedAt: number;
}

export interface RemoteWorkspaceManifest {
  ownerId: string;
  activeStationId: string;
  activeFy: string;
  globalHash: string;
  stationCount: number;
  chunkCount: number;
  totalSalesCount: number;
  totalPurchasesCount: number;
  chunkIds: string[];
}

export interface CloudPlanSummary {
  stationCount: number;
  chunkCount: number;
  totalSalesCount: number;
  totalPurchasesCount: number;
  globalHash: string;
  estimatedDirtyWrites: number;
}

export interface UploadSyncResult {
  uploadedChunks: number;
  deletedChunks: number;
  uploadedStations: number;
  skippedUnchangedChunks: number;
  totalChunks: number;
  totalSalesCount: number;
  totalPurchasesCount: number;
  globalHash: string;
}

export interface PullSyncResult {
  status: 'up_to_date' | 'no_remote_backup' | 'pulled';
  manifest?: RemoteWorkspaceManifest;
  companies?: Company[];
  sales?: SalesRecord[];
  purchases?: PurchaseRecord[];
  readsUsed: number;
}

function sanitizeId(raw: string, fallback = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = cleaned || fallback;
  return base.slice(0, 128);
}

function clampStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function finiteNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100000000, n));
}

function signedFiniteNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Deterministic 64-bit-style hex digest via dual FNV-1a passes.
 */
function computeContentHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function loadSyncCache(uid: string): SyncCacheState | null {
  try {
    const raw = localStorage.getItem(`${SYNC_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SyncCacheState;
    if (parsed && typeof parsed === 'object') {
      return {
        globalHash: String(parsed.globalHash || ''),
        stationHashes: parsed.stationHashes || {},
        chunkHashes: parsed.chunkHashes || {},
        remoteChunkIds: Array.isArray(parsed.remoteChunkIds) ? parsed.remoteChunkIds : [],
        hasProfile: Boolean(parsed.hasProfile),
        hasManifest: Boolean(parsed.hasManifest),
        lastSyncedAt: Number(parsed.lastSyncedAt || 0),
      };
    }
  } catch {
    // Ignore corrupt local cache
  }
  return null;
}

function saveSyncCache(uid: string, cache: SyncCacheState): void {
  try {
    localStorage.setItem(`${SYNC_CACHE_PREFIX}${uid}`, JSON.stringify(cache));
  } catch {
    // Ignore localStorage quota failures for tiny sync metadata
  }
}

export function clearSyncCache(uid: string): void {
  try {
    localStorage.removeItem(`${SYNC_CACHE_PREFIX}${uid}`);
  } catch {
    // Ignore
  }
}

function buildSanitizedStationData(ownerId: string, company: Company) {
  const id = sanitizeId(company.id, 'co-1');
  const payload: Record<string, unknown> = {
    ownerId,
    id,
    name: clampStr(company.name || 'Unnamed Station', 160) || 'Unnamed Station',
    location: clampStr(company.location || 'Nepal', 160),
    code: clampStr(company.code || '', 64),
    pan: clampStr(company.pan || '', 64),
    depot: clampStr(company.depot || '', 120),
    portalLoginSet: Boolean(company.portalLoginSet),
    portalUsername: clampStr(company.portalUsername || '', 120),
    portalPassword: clampStr(company.portalPassword || '', 200),
    portalUrl: clampStr(company.portalUrl || '', 256),
    softwareLinked: Boolean(company.softwareLinked),
    softwareType: clampStr(company.softwareType || '', 120),
    softwareHostUrl: clampStr(company.softwareHostUrl || '', 512),
    softwareUsername: clampStr(company.softwareUsername || '', 120),
    softwarePassword: clampStr(company.softwarePassword || '', 200),
    isActive: Boolean(company.isActive),
    msOpeningStockL: finiteNum(company.msOpeningStockL, 0),
    hsdOpeningStockL: finiteNum(company.hsdOpeningStockL, 0),
  };

  if (company.msTankCapacityL !== undefined && Number.isFinite(Number(company.msTankCapacityL))) {
    payload.msTankCapacityL = finiteNum(company.msTankCapacityL, 0);
  }
  if (company.hsdTankCapacityL !== undefined && Number.isFinite(Number(company.hsdTankCapacityL))) {
    payload.hsdTankCapacityL = finiteNum(company.hsdTankCapacityL, 0);
  }
  if (company.msPhysicalDipL !== undefined && Number.isFinite(Number(company.msPhysicalDipL))) {
    payload.msPhysicalDipL = finiteNum(company.msPhysicalDipL, 0);
  }
  if (company.hsdPhysicalDipL !== undefined && Number.isFinite(Number(company.hsdPhysicalDipL))) {
    payload.hsdPhysicalDipL = finiteNum(company.hsdPhysicalDipL, 0);
  }

  return { id, payload, hash: computeContentHash(JSON.stringify(payload)) };
}

function sanitizeSalesRecord(r: SalesRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: clampStr(r.id || '', 128),
    stationId: sanitizeId(r.stationId, 'co-1'),
    fiscalYear: clampStr(r.fiscalYear || '', 64),
    billNo: clampStr(r.billNo || '', 64),
    date: clampStr(r.date || '', 32),
    nepaliDate: clampStr(r.nepaliDate || '', 32),
    customer: clampStr(r.customer || '', 160),
    product: clampStr(r.product || 'Diesel', 32),
    quantityL: signedFiniteNum(r.quantityL, 0),
    rate: signedFiniteNum(r.rate, 0),
    grossSales: signedFiniteNum(r.grossSales, 0),
    taxableAmount: signedFiniteNum(r.taxableAmount, 0),
    vatAmount: signedFiniteNum(r.vatAmount, 0),
    isCreditNote: Boolean(r.isCreditNote),
  };
  if (r.sn !== undefined && Number.isFinite(Number(r.sn))) out.sn = Number(r.sn);
  if (r.customerPan) out.customerPan = clampStr(r.customerPan, 32);
  if (r.productDetail) out.productDetail = clampStr(r.productDetail, 80);
  if (r.originalInvoiceRef) out.originalInvoiceRef = clampStr(r.originalInvoiceRef, 64);
  if (r.isGrouped) out.isGrouped = true;
  if (r.groupedCount !== undefined && Number.isFinite(Number(r.groupedCount))) {
    out.groupedCount = Number(r.groupedCount);
  }
  if (r.notes) out.notes = clampStr(r.notes, 240);
  return out;
}

function sanitizePurchaseRecord(r: PurchaseRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: clampStr(r.id || '', 128),
    stationId: sanitizeId(r.stationId, 'co-1'),
    fiscalYear: clampStr(r.fiscalYear || '', 64),
    chalanNo: clampStr(r.chalanNo || '', 64),
    date: clampStr(r.date || '', 32),
    nepaliDate: clampStr(r.nepaliDate || '', 32),
    depot: clampStr(r.depot || '', 120),
    product: clampStr(r.product || 'HSD', 32),
    quantityL: signedFiniteNum(r.quantityL, 0),
    baseRate: signedFiniteNum(r.baseRate, 0),
    grossPurchase: signedFiniteNum(r.grossPurchase, 0),
    taxableAmount: signedFiniteNum(r.taxableAmount, 0),
    vatAmount: signedFiniteNum(r.vatAmount, 0),
  };
  if (r.sn !== undefined && Number.isFinite(Number(r.sn))) out.sn = Number(r.sn);
  if (r.nocInvoiceNo) out.nocInvoiceNo = clampStr(r.nocInvoiceNo, 64);
  if (r.month) out.month = clampStr(r.month, 32);
  if (r.supplier) out.supplier = clampStr(r.supplier, 160);
  if (r.pan) out.pan = clampStr(r.pan, 32);
  if (r.productDetail) out.productDetail = clampStr(r.productDetail, 80);
  if (r.category) out.category = clampStr(r.category, 32);
  if (r.quantityKl !== undefined && Number.isFinite(Number(r.quantityKl))) {
    out.quantityKl = Number(r.quantityKl);
  }
  if (r.isDebitNote) out.isDebitNote = true;
  if (r.originalInvoiceRef) out.originalInvoiceRef = clampStr(r.originalInvoiceRef, 64);
  if (r.tankerNo) out.tankerNo = clampStr(r.tankerNo, 48);
  if (r.invoicesCount !== undefined && Number.isFinite(Number(r.invoicesCount))) {
    out.invoicesCount = Number(r.invoicesCount);
  }
  if (r.source) out.source = clampStr(r.source, 48);
  if (r.notes) out.notes = clampStr(r.notes, 240);
  return out;
}

function resolveNepaliMonthKey(nepaliDate?: string, adDate?: string): string {
  const bsClean = String(nepaliDate || '').trim();
  const bsMatch = bsClean.match(/^(\d{4})[./-](\d{1,2})[./-]/);
  if (bsMatch) {
    return String(parseInt(bsMatch[2], 10)).padStart(2, '0').slice(0, 16);
  }
  const adClean = String(adDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(adClean)) {
    const mapped = mapAdDateToBs(adClean.slice(0, 10));
    if (mapped?.bsMonthFormatted) {
      return mapped.bsMonthFormatted.slice(0, 16);
    }
  }
  return '00';
}

function slugFiscalYear(fy?: string): string {
  const digits = String(fy || '').match(/\d{4}/);
  if (digits) return digits[0];
  return sanitizeId(fy || 'fy', 'fy').slice(0, 20);
}

interface PreparedChunk {
  chunkId: string;
  stationId: string;
  fiscalYear: string;
  kind: 'sales' | 'purchases';
  monthKey: string;
  chunkIndex: number;
  recordCount: number;
  contentHash: string;
  records: Record<string, unknown>[];
}

function buildPreparedDataset(
  ownerId: string,
  companies: Company[],
  sales: SalesRecord[],
  purchases: PurchaseRecord[]
) {
  const validStationIds = new Set<string>();
  const stations = companies.map((c) => {
    const s = buildSanitizedStationData(ownerId, c);
    validStationIds.add(s.id);
    return s;
  });

  // Group sales and purchases only for existing stations (matches firestore.rules hasStation invariant)
  const grouped = new Map<
    string,
    {
      stationId: string;
      fiscalYear: string;
      kind: 'sales' | 'purchases';
      monthKey: string;
      rows: Record<string, unknown>[];
    }
  >();

  for (const r of sales) {
    const stationId = sanitizeId(r.stationId, '');
    if (!stationId || !validStationIds.has(stationId)) continue;
    const fiscalYear = clampStr(r.fiscalYear || 'FY 2083-084 (Current)', 64) || 'FY 2083-084 (Current)';
    const monthKey = resolveNepaliMonthKey(r.nepaliDate, r.date);
    const groupKey = `${stationId}|${slugFiscalYear(fiscalYear)}|sales|${monthKey}`;
    let bucket = grouped.get(groupKey);
    if (!bucket) {
      bucket = { stationId, fiscalYear, kind: 'sales', monthKey, rows: [] };
      grouped.set(groupKey, bucket);
    }
    bucket.rows.push(sanitizeSalesRecord(r));
  }

  for (const r of purchases) {
    const stationId = sanitizeId(r.stationId, '');
    if (!stationId || !validStationIds.has(stationId)) continue;
    const fiscalYear = clampStr(r.fiscalYear || 'FY 2083-084 (Current)', 64) || 'FY 2083-084 (Current)';
    const monthKey = resolveNepaliMonthKey(r.nepaliDate, r.date);
    const groupKey = `${stationId}|${slugFiscalYear(fiscalYear)}|purchases|${monthKey}`;
    let bucket = grouped.get(groupKey);
    if (!bucket) {
      bucket = { stationId, fiscalYear, kind: 'purchases', monthKey, rows: [] };
      grouped.set(groupKey, bucket);
    }
    bucket.rows.push(sanitizePurchaseRecord(r));
  }

  const chunks: PreparedChunk[] = [];
  const sortedKeys = Array.from(grouped.keys()).sort();

  for (const key of sortedKeys) {
    const bucket = grouped.get(key)!;
    bucket.rows.sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));

    for (let i = 0; i < bucket.rows.length; i += MAX_RECORDS_PER_CHUNK) {
      const slice = bucket.rows.slice(i, i + MAX_RECORDS_PER_CHUNK);
      const chunkIndex = Math.floor(i / MAX_RECORDS_PER_CHUNK);
      const stSlug = sanitizeId(bucket.stationId, 'co').slice(0, 40);
      const fySlug = slugFiscalYear(bucket.fiscalYear);
      const kindShort = bucket.kind === 'sales' ? 's' : 'p';
      const chunkId = sanitizeId(`${stSlug}_${fySlug}_${kindShort}_m${bucket.monthKey}_${chunkIndex}`, 'chunk');
      const contentHash = computeContentHash(JSON.stringify(slice));

      chunks.push({
        chunkId,
        stationId: bucket.stationId,
        fiscalYear: bucket.fiscalYear,
        kind: bucket.kind,
        monthKey: bucket.monthKey,
        chunkIndex,
        recordCount: slice.length,
        contentHash,
        records: slice,
      });
    }
  }

  const stationHashDigest = stations.map((s) => `${s.id}:${s.hash}`).join('|');
  const chunkHashDigest = chunks.map((c) => `${c.chunkId}:${c.contentHash}`).join('|');
  const globalHash = computeContentHash(`${stationHashDigest}||${chunkHashDigest}`);

  return {
    stations,
    chunks,
    globalHash,
    totalSalesCount: sales.filter((s) => validStationIds.has(sanitizeId(s.stationId, ''))).length,
    totalPurchasesCount: purchases.filter((p) => validStationIds.has(sanitizeId(p.stationId, ''))).length,
  };
}

export function previewCloudSyncPlan(
  uid: string | null | undefined,
  companies: Company[],
  sales: SalesRecord[],
  purchases: PurchaseRecord[]
): CloudPlanSummary {
  const prepared = buildPreparedDataset(uid || 'preview', companies, sales, purchases);
  const cache = uid ? loadSyncCache(uid) : null;
  let dirty = 0;
  if (!cache) {
    dirty = prepared.stations.length + prepared.chunks.length + (prepared.stations.length > 0 ? 1 : 0);
  } else {
    for (const s of prepared.stations) {
      if (cache.stationHashes[s.id] !== s.hash) dirty++;
    }
    for (const c of prepared.chunks) {
      if (cache.chunkHashes[c.chunkId] !== c.contentHash) dirty++;
    }
    if (dirty > 0) dirty += 1; // manifest update
  }
  return {
    stationCount: prepared.stations.length,
    chunkCount: prepared.chunks.length,
    totalSalesCount: prepared.totalSalesCount,
    totalPurchasesCount: prepared.totalPurchasesCount,
    globalHash: prepared.globalHash,
    estimatedDirtyWrites: dirty,
  };
}

async function ensureUserProfile(
  user: User,
  activeStationId: string,
  activeFy: string,
  cache: SyncCacheState | null
): Promise<void> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  if (cache?.hasProfile) {
    return;
  }

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  const cleanActiveStation = clampStr(activeStationId || '', 128);
  const cleanActiveFy = clampStr(activeFy || 'FY 2083-084 (Current)', 64);
  const displayName = clampStr(user.displayName || user.email?.split('@')[0] || 'User', 120);
  const email = clampStr(user.email || '', 200);

  if (!snap.exists()) {
    try {
      await setDoc(userRef, {
        ownerId: uid,
        displayName,
        email,
        activeStationId: cleanActiveStation,
        activeFy: cleanActiveFy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }
  } else {
    const existing = snap.data();
    if (
      existing?.displayName !== displayName ||
      existing?.email !== email ||
      existing?.activeStationId !== cleanActiveStation ||
      existing?.activeFy !== cleanActiveFy
    ) {
      try {
        await updateDoc(userRef, {
          displayName,
          email,
          activeStationId: cleanActiveStation,
          activeFy: cleanActiveFy,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, userPath);
      }
    }
  }
}

async function commitBatches(batches: { batch: WriteBatch; pathHint: string }[]): Promise<void> {
  for (const item of batches) {
    try {
      await item.batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, item.pathHint);
    }
  }
}

export async function uploadWorkspaceToFirestore(params: {
  user: User;
  companies: Company[];
  sales: SalesRecord[];
  purchases: PurchaseRecord[];
  activeStationId: string;
  activeFy: string;
  forceFull?: boolean;
}): Promise<UploadSyncResult> {
  const { user, companies, sales, purchases, activeStationId, activeFy, forceFull = false } = params;
  const uid = user.uid;
  const cache = forceFull ? null : loadSyncCache(uid);

  await ensureUserProfile(user, activeStationId, activeFy, cache);

  const prepared = buildPreparedDataset(uid, companies, sales, purchases);

  // Check remote manifest (1 read) + remote station IDs (only if cache missing)
  const manifestPath = `users/${uid}/workspace/manifest`;
  const manifestRef = doc(db, 'users', uid, 'workspace', 'manifest');
  let remoteManifestExists = Boolean(cache?.hasManifest);
  let remoteChunkIds = new Set<string>(cache?.remoteChunkIds || []);
  let remoteStationIds = new Set<string>(Object.keys(cache?.stationHashes || {}));

  if (!cache || forceFull) {
    try {
      const mSnap = await getDoc(manifestRef);
      remoteManifestExists = mSnap.exists();
      if (remoteManifestExists) {
        const mData = mSnap.data();
        if (Array.isArray(mData?.chunkIds)) {
          remoteChunkIds = new Set(mData.chunkIds.map((id: unknown) => String(id)));
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, manifestPath);
    }

    try {
      const stSnap = await getDocs(
        query(collection(db, 'users', uid, 'stations'), where('ownerId', '==', uid))
      );
      remoteStationIds = new Set(stSnap.docs.map((d) => d.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `users/${uid}/stations`);
    }
  }

  // Batch 1: Dirty stations only (must commit before new chunks so rules hasStation(stationId) succeeds)
  const stationBatches: { batch: WriteBatch; pathHint: string }[] = [];
  let currentBatch = writeBatch(db);
  let opsInBatch = 0;
  let uploadedStations = 0;

  const nextStationHashes: Record<string, string> = {};
  for (const s of prepared.stations) {
    nextStationHashes[s.id] = s.hash;
    const isUnchanged = !forceFull && cache?.stationHashes[s.id] === s.hash && remoteStationIds.has(s.id);
    if (isUnchanged) continue;

    const stRef = doc(db, 'users', uid, 'stations', s.id);
    if (remoteStationIds.has(s.id)) {
      const updatePayload: Record<string, unknown> = { ...s.payload, updatedAt: serverTimestamp() };
      delete updatePayload.ownerId;
      delete updatePayload.id;
      currentBatch.update(stRef, updatePayload);
    } else {
      currentBatch.set(stRef, {
        ...s.payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    uploadedStations++;
    opsInBatch++;
    if (opsInBatch >= MAX_BATCH_OPS) {
      stationBatches.push({ batch: currentBatch, pathHint: `users/${uid}/stations` });
      currentBatch = writeBatch(db);
      opsInBatch = 0;
    }
  }
  if (opsInBatch > 0) {
    stationBatches.push({ batch: currentBatch, pathHint: `users/${uid}/stations` });
  }
  if (stationBatches.length > 0) {
    await commitBatches(stationBatches);
  }

  // Batch 2: Dirty chunks + deleted stale chunks + manifest
  const chunkBatches: { batch: WriteBatch; pathHint: string }[] = [];
  currentBatch = writeBatch(db);
  opsInBatch = 0;
  let uploadedChunks = 0;
  let skippedUnchangedChunks = 0;
  let deletedChunks = 0;

  const activeChunkIdSet = new Set<string>();
  const nextChunkHashes: Record<string, string> = {};

  for (const chunk of prepared.chunks) {
    activeChunkIdSet.add(chunk.chunkId);
    nextChunkHashes[chunk.chunkId] = chunk.contentHash;

    const alreadyRemote = remoteChunkIds.has(chunk.chunkId);
    const unchanged = !forceFull && alreadyRemote && cache?.chunkHashes[chunk.chunkId] === chunk.contentHash;
    if (unchanged) {
      skippedUnchangedChunks++;
      continue;
    }

    const chunkRef = doc(db, 'users', uid, 'registerChunks', chunk.chunkId);
    if (alreadyRemote) {
      currentBatch.update(chunkRef, {
        fiscalYear: chunk.fiscalYear,
        kind: chunk.kind,
        monthKey: chunk.monthKey,
        chunkIndex: chunk.chunkIndex,
        recordCount: chunk.recordCount,
        contentHash: chunk.contentHash,
        records: chunk.records,
        updatedAt: serverTimestamp(),
      });
    } else {
      currentBatch.set(chunkRef, {
        ownerId: uid,
        stationId: chunk.stationId,
        fiscalYear: chunk.fiscalYear,
        kind: chunk.kind,
        monthKey: chunk.monthKey,
        chunkIndex: chunk.chunkIndex,
        recordCount: chunk.recordCount,
        contentHash: chunk.contentHash,
        records: chunk.records,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    uploadedChunks++;
    opsInBatch++;
    if (opsInBatch >= MAX_BATCH_OPS) {
      chunkBatches.push({ batch: currentBatch, pathHint: `users/${uid}/registerChunks` });
      currentBatch = writeBatch(db);
      opsInBatch = 0;
    }
  }

  // Delete chunks that existed remotely but are no longer present locally
  for (const oldChunkId of remoteChunkIds) {
    if (!activeChunkIdSet.has(oldChunkId)) {
      const oldRef = doc(db, 'users', uid, 'registerChunks', oldChunkId);
      currentBatch.delete(oldRef);
      deletedChunks++;
      opsInBatch++;
      if (opsInBatch >= MAX_BATCH_OPS) {
        chunkBatches.push({ batch: currentBatch, pathHint: `users/${uid}/registerChunks` });
        currentBatch = writeBatch(db);
        opsInBatch = 0;
      }
    }
  }

  const allChunkIds = Array.from(activeChunkIdSet).slice(0, MAX_CHUNKS_TRACKED);
  const manifestChanged =
    forceFull ||
    !remoteManifestExists ||
    !cache ||
    cache.globalHash !== prepared.globalHash ||
    uploadedChunks > 0 ||
    uploadedStations > 0 ||
    deletedChunks > 0;

  if (manifestChanged) {
    if (remoteManifestExists) {
      currentBatch.update(manifestRef, {
        activeStationId: clampStr(activeStationId || '', 128),
        activeFy: clampStr(activeFy || 'FY 2083-084 (Current)', 64),
        globalHash: prepared.globalHash,
        stationCount: prepared.stations.length,
        chunkCount: prepared.chunks.length,
        totalSalesCount: prepared.totalSalesCount,
        totalPurchasesCount: prepared.totalPurchasesCount,
        chunkIds: allChunkIds,
        updatedAt: serverTimestamp(),
      });
    } else {
      currentBatch.set(manifestRef, {
        ownerId: uid,
        activeStationId: clampStr(activeStationId || '', 128),
        activeFy: clampStr(activeFy || 'FY 2083-084 (Current)', 64),
        globalHash: prepared.globalHash,
        stationCount: prepared.stations.length,
        chunkCount: prepared.chunks.length,
        totalSalesCount: prepared.totalSalesCount,
        totalPurchasesCount: prepared.totalPurchasesCount,
        chunkIds: allChunkIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    opsInBatch++;
  }

  if (opsInBatch > 0) {
    chunkBatches.push({ batch: currentBatch, pathHint: `users/${uid}/registerChunks` });
  }
  if (chunkBatches.length > 0) {
    await commitBatches(chunkBatches);
  }

  saveSyncCache(uid, {
    globalHash: prepared.globalHash,
    stationHashes: nextStationHashes,
    chunkHashes: nextChunkHashes,
    remoteChunkIds: Array.from(activeChunkIdSet),
    hasProfile: true,
    hasManifest: true,
    lastSyncedAt: Date.now(),
  });

  return {
    uploadedChunks,
    deletedChunks,
    uploadedStations,
    skippedUnchangedChunks,
    totalChunks: prepared.chunks.length,
    totalSalesCount: prepared.totalSalesCount,
    totalPurchasesCount: prepared.totalPurchasesCount,
    globalHash: prepared.globalHash,
  };
}

export async function checkAndPullFromFirestore(params: {
  user: User;
  localCompanies: Company[];
  localSales: SalesRecord[];
  localPurchases: PurchaseRecord[];
  forcePull?: boolean;
}): Promise<PullSyncResult> {
  const { user, localCompanies, localSales, localPurchases, forcePull = false } = params;
  const uid = user.uid;
  const cache = loadSyncCache(uid);
  let readsUsed = 0;

  await ensureUserProfile(user, localCompanies[0]?.id || '', 'FY 2083-084 (Current)', cache);
  if (!cache?.hasProfile) readsUsed += 1;

  const manifestPath = `users/${uid}/workspace/manifest`;
  const manifestRef = doc(db, 'users', uid, 'workspace', 'manifest');
  let mSnap;
  try {
    mSnap = await getDoc(manifestRef);
    readsUsed += 1;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, manifestPath);
  }

  if (!mSnap.exists()) {
    return { status: 'no_remote_backup', readsUsed };
  }

  const mData = mSnap.data() as RemoteWorkspaceManifest;
  const localPrepared = buildPreparedDataset(uid, localCompanies, localSales, localPurchases);

  if (!forcePull && mData.globalHash && mData.globalHash === localPrepared.globalHash) {
    saveSyncCache(uid, {
      globalHash: localPrepared.globalHash,
      stationHashes: Object.fromEntries(localPrepared.stations.map((s) => [s.id, s.hash])),
      chunkHashes: Object.fromEntries(localPrepared.chunks.map((c) => [c.chunkId, c.contentHash])),
      remoteChunkIds: localPrepared.chunks.map((c) => c.chunkId),
      hasProfile: true,
      hasManifest: true,
      lastSyncedAt: Date.now(),
    });
    return { status: 'up_to_date', manifest: mData, readsUsed };
  }

  let stSnap;
  try {
    stSnap = await getDocs(
      query(collection(db, 'users', uid, 'stations'), where('ownerId', '==', uid))
    );
    readsUsed += Math.max(1, stSnap.docs.length);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/stations`);
  }

  let chunkSnap;
  try {
    chunkSnap = await getDocs(
      query(collection(db, 'users', uid, 'registerChunks'), where('ownerId', '==', uid))
    );
    readsUsed += Math.max(1, chunkSnap.docs.length);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/registerChunks`);
  }

  const companies: Company[] = stSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: String(data.id || d.id),
      name: String(data.name || ''),
      location: String(data.location || 'Nepal'),
      code: String(data.code || ''),
      pan: String(data.pan || ''),
      depot: String(data.depot || ''),
      portalLoginSet: Boolean(data.portalLoginSet),
      portalUsername: data.portalUsername ? String(data.portalUsername) : undefined,
      portalPassword: data.portalPassword ? String(data.portalPassword) : undefined,
      portalUrl: data.portalUrl ? String(data.portalUrl) : undefined,
      softwareLinked: Boolean(data.softwareLinked),
      softwareType: data.softwareType ? String(data.softwareType) : undefined,
      softwareHostUrl: data.softwareHostUrl ? String(data.softwareHostUrl) : undefined,
      softwareUsername: data.softwareUsername ? String(data.softwareUsername) : undefined,
      softwarePassword: data.softwarePassword ? String(data.softwarePassword) : undefined,
      isActive: Boolean(data.isActive),
      msOpeningStockL: Number(data.msOpeningStockL || 0),
      hsdOpeningStockL: Number(data.hsdOpeningStockL || 0),
      msTankCapacityL: data.msTankCapacityL !== undefined ? Number(data.msTankCapacityL) : undefined,
      hsdTankCapacityL: data.hsdTankCapacityL !== undefined ? Number(data.hsdTankCapacityL) : undefined,
      msPhysicalDipL: data.msPhysicalDipL !== undefined ? Number(data.msPhysicalDipL) : undefined,
      hsdPhysicalDipL: data.hsdPhysicalDipL !== undefined ? Number(data.hsdPhysicalDipL) : undefined,
    };
  });

  const sales: SalesRecord[] = [];
  const purchases: PurchaseRecord[] = [];
  const remoteChunkIds: string[] = [];
  const remoteChunkHashes: Record<string, string> = {};

  for (const d of chunkSnap.docs) {
    const data = d.data();
    remoteChunkIds.push(d.id);
    if (typeof data.contentHash === 'string') {
      remoteChunkHashes[d.id] = data.contentHash;
    }
    const recs = Array.isArray(data.records) ? data.records : [];
    if (data.kind === 'sales') {
      for (const item of recs) {
        sales.push(item as SalesRecord);
      }
    } else if (data.kind === 'purchases') {
      for (const item of recs) {
        purchases.push(item as PurchaseRecord);
      }
    }
  }

  const pulledPrepared = buildPreparedDataset(uid, companies, sales, purchases);
  saveSyncCache(uid, {
    globalHash: mData.globalHash || pulledPrepared.globalHash,
    stationHashes: Object.fromEntries(pulledPrepared.stations.map((s) => [s.id, s.hash])),
    chunkHashes: remoteChunkHashes,
    remoteChunkIds,
    hasProfile: true,
    hasManifest: true,
    lastSyncedAt: Date.now(),
  });

  return {
    status: 'pulled',
    manifest: mData,
    companies,
    sales,
    purchases,
    readsUsed,
  };
}
