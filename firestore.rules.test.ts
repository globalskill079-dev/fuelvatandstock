/**
 * Phase 0: Security TDD Specification for AutoVAT Nepal Firestore Rules.
 * Verifies that all "Dirty Dozen" attack payloads targeting Identity, Integrity,
 * Array Bounds, Timestamps, and Cross-Tenant Isolation are rejected with PERMISSION_DENIED.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  auth: { uid: string; emailVerified: boolean } | null;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated user create on /users/u1',
    auth: null,
    operation: 'create',
    path: 'users/u1',
    payload: {
      ownerId: 'u1',
      displayName: 'Attacker',
      email: 'a@example.com',
      activeStationId: '',
      activeFy: 'FY 2083-084 (Current)',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email user write on /users/u1/stations/co-1',
    auth: { uid: 'u1', emailVerified: false },
    operation: 'create',
    path: 'users/u1/stations/co-1',
    payload: { ownerId: 'u1', id: 'co-1', name: 'Test Pump' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-tenant PII read on /users/u1 by u2',
    auth: { uid: 'u2', emailVerified: true },
    operation: 'get',
    path: 'users/u1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Cross-tenant list query on /users/u1/registerChunks by u2',
    auth: { uid: 'u2', emailVerified: true },
    operation: 'list',
    path: 'users/u1/registerChunks',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Identity spoofing with mismatched ownerId',
    auth: { uid: 'u1', emailVerified: true },
    operation: 'create',
    path: 'users/u1/stations/co-1',
    payload: { ownerId: 'u2', id: 'co-1', name: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow field injection (isAdmin: true) on UserProfile',
    auth: { uid: 'u1', emailVerified: true },
    operation: 'create',
    path: 'users/u1',
    payload: {
      ownerId: 'u1',
      displayName: 'User',
      email: 'u1@example.com',
      activeStationId: '',
      activeFy: 'FY 2083-084 (Current)',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned RegisterChunk referencing nonexistent station',
    auth: { uid: 'u1', emailVerified: true },
    operation: 'create',
    path: 'users/u1/registerChunks/chunk-orphan',
    payload: {
      ownerId: 'u1',
      stationId: 'nonexistent-station',
      fiscalYear: 'FY 2083-084 (Current)',
      kind: 'sales',
      monthKey: '04',
      chunkIndex: 0,
      recordCount: 0,
      contentHash: 'abcd',
      records: [],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'ID poisoning with invalid characters or >128 length',
    auth: { uid: 'u1', emailVerified: true },
    operation: 'create',
    path: `users/u1/stations/${'x'.repeat(130)}`,
    payload: { ownerId: 'u1', id: 'x'.repeat(130), name: 'Poison' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immortal field tampering (ownerId/createdAt mutation on update)',
    auth: { uid: 'u1', emailVerified: true },
    operation: 'update',
    path: 'users/u1/stations/co-1',
    payload: { ownerId: 'u2' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Client timestamp forgery (non-serverTimestamp createdAt)',
    auth: { uid: 'u1', emailVerified: true },
    operation: 'create',
    path: 'users/u1/workspace/manifest',
    payload: {
      ownerId: 'u1',
      activeStationId: 'co-1',
      activeFy: 'FY 2083-084 (Current)',
      globalHash: 'h1',
      stationCount: 1,
      chunkCount: 0,
      totalSalesCount: 0,
      totalPurchasesCount: 0,
      chunkIds: [],
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Array overflow (>200 records in RegisterChunk) or invalid element type',
    auth: { uid: 'u1', emailVerified: true },
    operation: 'create',
    path: 'users/u1/registerChunks/chunk-overflow',
    payload: {
      ownerId: 'u1',
      stationId: 'co-1',
      fiscalYear: 'FY 2083-084 (Current)',
      kind: 'sales',
      monthKey: '04',
      chunkIndex: 0,
      recordCount: 201,
      contentHash: 'abcd',
      records: Array.from({ length: 201 }, () => ({ id: 'r' })),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Value poisoning on update (invalid enum kind)',
    auth: { uid: 'u1', emailVerified: true },
    operation: 'update',
    path: 'users/u1/registerChunks/chunk-1',
    payload: { kind: 'admin_dump' },
    expected: 'PERMISSION_DENIED',
  },
];
