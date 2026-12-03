import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// CRITICAL: Pass firestoreDatabaseId from firebase-applet-config.json
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_CONSOLE_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
export const FIREBASE_PRICING_URL = 'https://firebase.google.com/pricing#cloud-firestore';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface QuotaCheckResult {
  isQuota: boolean;
  isFreeReadUnits: boolean;
  message: string;
  consoleUpgradeUrl: string;
}

export function checkQuotaError(error: unknown): QuotaCheckResult {
  const rawMessage = error instanceof Error ? error.message : String(error || '');
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code || '')
    : '';
  const lower = `${code} ${rawMessage}`.toLowerCase();
  const isFreeReadUnits = lower.includes('free daily read units per project');
  const isQuota =
    code === 'resource-exhausted' ||
    lower.includes('resource-exhausted') ||
    lower.includes('quota exceeded') ||
    isFreeReadUnits;

  return {
    isQuota,
    isFreeReadUnits,
    message: rawMessage,
    consoleUpgradeUrl: FIREBASE_CONSOLE_UPGRADE_URL,
  };
}

export class QuotaExceededSyncError extends Error {
  readonly isFreeReadUnits: boolean;
  readonly consoleUpgradeUrl: string;

  constructor(message: string, isFreeReadUnits: boolean, consoleUpgradeUrl: string) {
    super(message);
    this.name = 'QuotaExceededSyncError';
    this.isFreeReadUnits = isFreeReadUnits;
    this.consoleUpgradeUrl = consoleUpgradeUrl;
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const quota = checkQuotaError(error);
  if (quota.isQuota) {
    throw new QuotaExceededSyncError(
      quota.message || 'Quota exceeded.',
      quota.isFreeReadUnits,
      quota.consoleUpgradeUrl
    );
  }

  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export { firebaseConfig };
