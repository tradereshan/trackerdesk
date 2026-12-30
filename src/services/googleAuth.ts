import type { Auth, GoogleAuthProvider, User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive.readonly',
] as const;

const CURRENT_SCOPE_VERSION = 'sheets+gmail+drive-v1';

let isSigningIn = false;

const TOKEN_KEY = 'cd-google-sheets-token-v1';
const TOKEN_AT_KEY = 'cd-google-sheets-token-at-v1';
const TOKEN_SCOPE_VER_KEY = 'cd-google-scope-ver-v1';
const CONFIG_HINT_KEY = 'cd-gsheets-config-v1';
const TOKEN_TTL_MS = 50 * 60 * 1000; // 50 minutes TTL

let cachedAccessToken: string | null = (() => {
  try {
    const at = localStorage.getItem(TOKEN_AT_KEY);
    const token = localStorage.getItem(TOKEN_KEY);
    if (at && token && Date.now() - Number(at) < TOKEN_TTL_MS) {
      return token;
    }
  } catch {
    // ignore
  }
  return null;
})();

let cachedScopeVersion: string | null = (() => {
  try {
    return localStorage.getItem(TOKEN_SCOPE_VER_KEY);
  } catch {
    return null;
  }
})();

const saveToken = (token: string) => {
  cachedAccessToken = token;
  cachedScopeVersion = CURRENT_SCOPE_VERSION;
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(TOKEN_AT_KEY, String(Date.now()));
    localStorage.setItem(TOKEN_SCOPE_VER_KEY, CURRENT_SCOPE_VERSION);
  } catch {
    // ignore
  }
};

const removeToken = () => {
  cachedAccessToken = null;
  cachedScopeVersion = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_AT_KEY);
    localStorage.removeItem(TOKEN_SCOPE_VER_KEY);
  } catch {
    // ignore
  }
};

interface AuthRuntime {
  auth: Auth;
  provider: GoogleAuthProvider;
  onAuthStateChanged: typeof import('firebase/auth').onAuthStateChanged;
  signInWithPopup: typeof import('firebase/auth').signInWithPopup;
  GoogleAuthProvider: typeof import('firebase/auth').GoogleAuthProvider;
}

let runtimePromise: Promise<AuthRuntime> | null = null;

function loadAuthRuntime(): Promise<AuthRuntime> {
  if (!runtimePromise) {
    runtimePromise = Promise.all([
      import('firebase/app'),
      import('firebase/auth'),
    ]).then(([fbApp, fbAuth]) => {
      const app = fbApp.getApps().length
        ? fbApp.getApp()
        : fbApp.initializeApp(firebaseConfig);
      const auth = fbAuth.getAuth(app);
      const provider = new fbAuth.GoogleAuthProvider();
      SCOPES.forEach((scope) => provider.addScope(scope));
      provider.setCustomParameters({
        prompt: 'consent select_account',
      });
      return {
        auth,
        provider,
        onAuthStateChanged: fbAuth.onAuthStateChanged,
        signInWithPopup: fbAuth.signInWithPopup,
        GoogleAuthProvider: fbAuth.GoogleAuthProvider,
      };
    });
  }
  return runtimePromise;
}

function hasSavedSheetsSessionHint(): boolean {
  if (cachedAccessToken) return true;
  try {
    return Boolean(localStorage.getItem(CONFIG_HINT_KEY));
  } catch {
    return false;
  }
}

export const initGoogleAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void
) => {
  let cancelled = false;
  let unsubAuth: (() => void) | null = null;
  let idleId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const start = () => {
    loadAuthRuntime()
      .then((rt) => {
        if (cancelled) return;
        unsubAuth = rt.onAuthStateChanged(rt.auth, (user: User | null) => {
          if (user) {
            const token = getGoogleAccessToken();
            if (token) {
              onAuthSuccess?.(user, token);
            } else if (!isSigningIn) {
              removeToken();
              onAuthFailure?.(user);
            }
          } else {
            removeToken();
            onAuthFailure?.(null);
          }
        });
      })
      .catch(() => {
        if (!cancelled) onAuthFailure?.(null);
      });
  };

  if (hasSavedSheetsSessionHint()) {
    start();
  } else {
    const ric = (window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }).requestIdleCallback;
    if (typeof ric === 'function') {
      idleId = ric(start, { timeout: 3000 });
    } else {
      timerId = setTimeout(start, 2000);
    }
  }

  return () => {
    cancelled = true;
    if (idleId !== null) {
      const cancelRic = (window as unknown as { cancelIdleCallback?: (id: number) => void })
        .cancelIdleCallback;
      cancelRic?.(idleId);
    }
    if (timerId !== null) clearTimeout(timerId);
    unsubAuth?.();
  };
};

export const FIREBASE_AUTH_SETTINGS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

export const isUnauthorizedDomainMessage = (msg: string | null | undefined): boolean =>
  Boolean(msg && (msg.includes('unauthorized-domain') || msg.includes('Authorized domains')));

export const formatGoogleAuthError = (err: unknown): string => {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMsg = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/unauthorized-domain' || rawMsg.includes('auth/unauthorized-domain')) {
    const host =
      typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname
        : 'this domain';
    return `Domain "${host}" is not allowed in Firebase Authentication (auth/unauthorized-domain). Add "${host}" under Authentication → Settings → Authorized domains in Firebase Console for project ${firebaseConfig.projectId}, then retry.`;
  }
  if (code === 'auth/popup-blocked' || rawMsg.includes('auth/popup-blocked')) {
    return 'Google sign-in pop-up was blocked by the browser. Please allow pop-ups for this site and try again.';
  }
  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    rawMsg.includes('auth/popup-closed-by-user')
  ) {
    return 'Google sign-in pop-up was closed before finishing. Please try again.';
  }
  if (code === 'auth/operation-not-allowed' || rawMsg.includes('auth/operation-not-allowed')) {
    return `Google sign-in is not enabled in Firebase Authentication for project ${firebaseConfig.projectId}.`;
  }
  return rawMsg || 'Google sign-in was cancelled or blocked.';
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const rt = await loadAuthRuntime();
    const result = await rt.signInWithPopup(rt.auth, rt.provider);
    const credential = rt.GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in completed, but no Google access token was returned.');
    }
    saveToken(credential.accessToken);
    return { user: result.user, accessToken: credential.accessToken };
  } catch (err) {
    throw new Error(formatGoogleAuthError(err));
  } finally {
    isSigningIn = false;
  }
};

export const getGoogleAccessToken = (): string | null => {
  try {
    const at = localStorage.getItem(TOKEN_AT_KEY);
    const token = localStorage.getItem(TOKEN_KEY);
    if (at && token && Date.now() - Number(at) < TOKEN_TTL_MS) {
      cachedAccessToken = token;
      return token;
    }
  } catch {
    // ignore
  }
  return cachedAccessToken;
};

export const hasCurrentGoogleScopes = (): boolean => {
  if (!getGoogleAccessToken()) return false;
  try {
    const savedVer = localStorage.getItem(TOKEN_SCOPE_VER_KEY) || cachedScopeVersion;
    return savedVer === CURRENT_SCOPE_VERSION;
  } catch {
    return cachedScopeVersion === CURRENT_SCOPE_VERSION;
  }
};

export const clearGoogleAccessToken = (): void => {
  removeToken();
};

export const getGoogleUserEmail = async (): Promise<string | null> => {
  try {
    const rt = await loadAuthRuntime();
    return rt.auth.currentUser?.email ?? null;
  } catch {
    return null;
  }
};

export const googleLogout = async (): Promise<void> => {
  removeToken();
  const rt = await loadAuthRuntime();
  await rt.auth.signOut();
};
