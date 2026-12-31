import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import provisionedConfig from '../../firebase-applet-config.json';

/**
 * Centralized Firebase initialization for SalesPilot AI (Vite + React SPA).
 *
 * Reads `VITE_FIREBASE_*` environment variables first (for standalone / custom
 * deployments), falling back cleanly to the AI Studio provisioned configuration
 * in `firebase-applet-config.json`.
 *
 * Note: Client Firebase configuration values are public identifiers scoped by
 * Firestore Security Rules — never place private server keys or Admin SDK
 * credentials in client code.
 */
function resolveFirebaseOptions(): { options: FirebaseOptions; databaseId: string } {
  const envApiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  const envProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
  const envAppId = import.meta.env.VITE_FIREBASE_APP_ID?.trim();
  const envDatabaseId = import.meta.env.VITE_FIREBASE_DATABASE_ID?.trim();

  if (envApiKey && envProjectId && envAppId) {
    return {
      options: {
        apiKey: envApiKey,
        authDomain:
          import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || `${envProjectId}.firebaseapp.com`,
        projectId: envProjectId,
        storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
        messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
        appId: envAppId,
      },
      databaseId: envDatabaseId || provisionedConfig.firestoreDatabaseId || '(default)',
    };
  }

  return {
    options: {
      apiKey: provisionedConfig.apiKey,
      authDomain: provisionedConfig.authDomain,
      projectId: provisionedConfig.projectId,
      storageBucket: provisionedConfig.storageBucket,
      messagingSenderId: provisionedConfig.messagingSenderId,
      appId: provisionedConfig.appId,
    },
    databaseId: provisionedConfig.firestoreDatabaseId,
  };
}

const resolved = resolveFirebaseOptions();

export const isFirebaseConfigured: boolean = Boolean(
  resolved.options.apiKey && resolved.options.projectId && resolved.options.appId
);

export const firebaseProjectId: string = resolved.options.projectId || '';
export const firestoreDatabaseId: string = resolved.databaseId;

// Guard against duplicate Firebase initialization during dev/re-evaluation
export const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(resolved.options);

function createFirestoreInstance(firebaseApp: FirebaseApp, databaseId: string): Firestore {
  try {
    // Auto-detect buffering proxies using classic XHR transport (useFetchStreams: false)
    // and a 15s long-polling timeout matching Firestore's WebChannel handshake hint.
    // Avoids Fetch-stream stalls inside embedded iframes, VPNs, and mobile proxies.
    const settings: FirestoreSettings & { useFetchStreams?: boolean } = {
      experimentalAutoDetectLongPolling: true,
      experimentalLongPollingOptions: { timeoutSeconds: 15 },
      useFetchStreams: false,
    };
    return initializeFirestore(firebaseApp, settings, databaseId);
  } catch {
    return getFirestore(firebaseApp, databaseId);
  }
}

function createAuthInstance(firebaseApp: FirebaseApp): Auth {
  if (typeof window !== 'undefined') {
    try {
      return initializeAuth(firebaseApp, {
        persistence: [browserLocalPersistence, indexedDBLocalPersistence],
        popupRedirectResolver: browserPopupRedirectResolver,
      });
    } catch {
      return getAuth(firebaseApp);
    }
  }
  return getAuth(firebaseApp);
}

// CRITICAL: always connect to the provisioned named Firestore databaseId
export const db: Firestore = createFirestoreInstance(app, resolved.databaseId);
export const auth: Auth = createAuthInstance(app);
export const storage: FirebaseStorage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function isFirestoreOfflineError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return typeof error === 'string' && error.toLowerCase().includes('client is offline');
  }
  const code = 'code' in error ? String((error as { code?: unknown }).code || '') : '';
  const msg = 'message' in error ? String((error as { message?: unknown }).message || '') : '';
  const lower = msg.toLowerCase();
  return (
    code === 'unavailable' ||
    lower.includes('client is offline') ||
    lower.includes('could not reach cloud firestore backend')
  );
}

let networkRecoveryPromise: Promise<void> | null = null;

async function ensureFirestoreNetworkReady(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  if (!networkRecoveryPromise) {
    networkRecoveryPromise = enableNetwork(db)
      .catch(() => {})
      .finally(() => {
        networkRecoveryPromise = null;
      });
  }
  await networkRecoveryPromise;
}

export async function withFirestoreRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= maxRetries || !isFirestoreOfflineError(error)) {
        throw error;
      }
      attempt += 1;
      await ensureFirestoreNetworkReady();
      await new Promise((resolve) => setTimeout(resolve, attempt * 350));
    }
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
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
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function checkFirestoreRestReachable(timeoutMs = 5000): Promise<boolean> {
  if (!resolved.options.projectId || !resolved.options.apiKey || !resolved.databaseId) {
    return false;
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      resolved.options.projectId
    )}/databases/${encodeURIComponent(
      resolved.databaseId
    )}/documents/test/connection?key=${encodeURIComponent(resolved.options.apiKey)}`;
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    // Any 2xx-4xx status (including 403 from security rules) confirms backend reachability.
    return response.status >= 200 && response.status < 500;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Re-enable Firestore network transport automatically when browser regains connectivity
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void ensureFirestoreNetworkReady();
  });
}

// Startup connectivity verification
export async function testConnection(): Promise<void> {
  if (!isFirebaseConfigured) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    await withFirestoreRetry(() => getDocFromServer(doc(db, 'test', 'connection')), 1);
  } catch (error) {
    if (error instanceof Error && isFirestoreOfflineError(error)) {
      const restReachable = await checkFirestoreRestReachable();
      if (restReachable) {
        void ensureFirestoreNetworkReady();
        console.warn(
          'Firestore real-time stream delayed; backend is reachable over HTTPS and reconnecting.'
        );
      } else {
        console.error('Firebase connection check failed: client is offline. Verify configuration.');
      }
    }
  }
}

if (typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 0);
}
