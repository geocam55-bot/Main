/**
 * Shared helper for building headers when calling the Supabase Edge Function server.
 *
 * The Supabase gateway requires `Authorization: Bearer <publicAnonKey>` to invoke
 * edge functions.  The user's session JWT is passed in a separate `X-User-Token`
 * header so the server handler can authenticate the caller.
 *
 * We gate all header-building behind an "auth ready" promise so that callers never
 * fire requests before the Supabase auth layer has finished hydrating the session
 * from localStorage on page load.
 */

import { createClient, handleAuthError } from './supabase/client';
import { publicAnonKey } from './supabase/info';

const supabase = createClient();

// ── Auth-ready gate ────────────────────────────────────────────────────
// Resolves once the Supabase auth layer has delivered its first session
// (the INITIAL_SESSION event).  Any code that calls `getServerHeaders()`
// before this fires will wait instead of sending a tokenless request.
let _authReady: (v?: unknown) => void;
const _authReadyPromise = new Promise((resolve) => {
  _authReady = resolve;
});

// ── Proactive token cache via auth state listener ──────────────────────
let _cachedToken: string | null = null;
let _cachedTokenExpiresAtMs: number | null = null;
let _tokenRequestInFlight: Promise<string | null> | null = null;
let _lastRefreshAttemptMs = 0;
const REFRESH_COOLDOWN_MS = 5_000;

// Keep the cache fresh whenever auth state changes (login, logout, refresh).
// The very first event Supabase fires is INITIAL_SESSION — resolve the gate.
const { data: { subscription: _authSub } } = supabase.auth.onAuthStateChange(
  (event, session) => {
    _cachedToken = session?.access_token ?? null;
    _cachedTokenExpiresAtMs = session?.expires_at ? session.expires_at * 1000 : null;
    // Resolve the gate on any first event (INITIAL_SESSION, SIGNED_IN, etc.)
    _authReady();
  },
);

// Safety net: if onAuthStateChange never fires (edge case), unblock after 2s
setTimeout(() => _authReady(), 2000);

function readStoredSessionFallback(): { token: string; expiresAtMs: number | null } | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem('prospaces_main_auth_token');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const token = parsed?.access_token || parsed?.currentSession?.access_token;
    const expSec = parsed?.expires_at || parsed?.currentSession?.expires_at;
    if (typeof token === 'string' && token.split('.').length === 3) {
      return {
        token,
        expiresAtMs: typeof expSec === 'number' ? expSec * 1000 : null,
      };
    }
  } catch {}
  return null;
}

/**
 * Get the current user's access token (session JWT).
 * Uses the cached auth state from Supabase's auth listener and refreshes only
 * when the cached token is missing or close to expiry.
 * Returns null if no valid session is available.
 */
export async function getUserAccessToken(): Promise<string | null> {
  if (_tokenRequestInFlight) {
    return _tokenRequestInFlight;
  }

  _tokenRequestInFlight = (async () => {
    // Wait for the auth layer to have delivered at least one session event.
    await _authReadyPromise;

    // First fallback: read current session directly if cache is empty.
    if (!_cachedToken) {
      try {
        const getSessionPromise = supabase.auth.getSession();
        const timeoutPromise = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 1500));
        const raceResult = await Promise.race([getSessionPromise, timeoutPromise]) as any;
        if (raceResult?.error) {
          handleAuthError(raceResult.error);
        }
        const session = raceResult?.data?.session || raceResult?.session;
        if (session?.access_token) {
          _cachedToken = session.access_token;
          _cachedTokenExpiresAtMs = session.expires_at ? session.expires_at * 1000 : null;
        }
      } catch (e) {
        handleAuthError(e);
      }
    }

    if (!_cachedToken) {
      const stored = readStoredSessionFallback();
      if (stored) {
        _cachedToken = stored.token;
        _cachedTokenExpiresAtMs = stored.expiresAtMs;
      }
    }

    const now = Date.now();
    const isActuallyExpired = _cachedTokenExpiresAtMs !== null && _cachedTokenExpiresAtMs <= now;
    const isExpiredOrStale = _cachedTokenExpiresAtMs !== null
      && _cachedTokenExpiresAtMs <= now + 5 * 60_000;

    if (_cachedToken && !isExpiredOrStale) {
      return _cachedToken;
    }

    if (_cachedToken && isExpiredOrStale && now - _lastRefreshAttemptMs >= REFRESH_COOLDOWN_MS) {
      _lastRefreshAttemptMs = now;
      try {
        const refreshPromise = supabase.auth.refreshSession();
        const timeoutPromise = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 2000));
        const raceResult = await Promise.race([refreshPromise, timeoutPromise]) as any;
        const refreshed = raceResult?.data?.session || raceResult?.session;
        const refreshError = raceResult?.error;
        if (refreshError) {
          handleAuthError(refreshError);
          if (isActuallyExpired) {
            _cachedToken = null;
            _cachedTokenExpiresAtMs = null;
            return null;
          }
          return _cachedToken;
        }
        if (refreshed?.access_token) {
          _cachedToken = refreshed.access_token;
          _cachedTokenExpiresAtMs = refreshed.expires_at ? refreshed.expires_at * 1000 : null;
          return refreshed.access_token;
        }
      } catch (e) {
        handleAuthError(e);
        if (isActuallyExpired) {
          _cachedToken = null;
          _cachedTokenExpiresAtMs = null;
          return null;
        }
      }
    }

    if (isActuallyExpired) {
      return null;
    }

    return _cachedToken;
  })();

  try {
    return await _tokenRequestInFlight;
  } finally {
    _tokenRequestInFlight = null;
  }
}

const APP_SESSION_STORAGE_KEY = 'prospaces_app_session_token';

function readStoredAppSessionToken(): string | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const tok = window.sessionStorage.getItem(APP_SESSION_STORAGE_KEY);
      if (typeof tok === 'string' && tok.startsWith('hs1.')) {
        return tok;
      }
    }
  } catch {}
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const tok = window.localStorage.getItem(APP_SESSION_STORAGE_KEY);
      if (typeof tok === 'string' && tok.startsWith('hs1.')) {
        try {
          window.sessionStorage?.setItem(APP_SESSION_STORAGE_KEY, tok);
        } catch {}
        return tok;
      }
    }
  } catch {}
  return null;
}

let _inMemoryAppSessionToken: string | null = readStoredAppSessionToken();

export function getAppSessionToken(): string | null {
  const tok = (_inMemoryAppSessionToken && _inMemoryAppSessionToken.startsWith('hs1.'))
    ? _inMemoryAppSessionToken
    : readStoredAppSessionToken();
  if (tok && !_inMemoryAppSessionToken) {
    _inMemoryAppSessionToken = tok;
  }
  return tok;
}

export function hasStoredAppSessionToken(): boolean {
  return Boolean(getAppSessionToken());
}

export function setAppSessionToken(token: string | null) {
  if (typeof token === 'string' && token.startsWith('hs1.')) {
    _inMemoryAppSessionToken = token;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(APP_SESSION_STORAGE_KEY, token);
      }
    } catch {}
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(APP_SESSION_STORAGE_KEY, token);
      }
    } catch {}
  } else if (token === null) {
    clearAppSessionToken();
  }
}

export function clearAppSessionToken() {
  _inMemoryAppSessionToken = null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(APP_SESSION_STORAGE_KEY);
    }
  } catch {}
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(APP_SESSION_STORAGE_KEY);
    }
  } catch {}
}

/**
 * Build headers for calling Supabase Edge Functions directly.
 * Omits X-App-Session and X-Requested-With which trigger CORS preflight failures on Supabase gateway.
 */
export async function getEdgeFunctionHeaders(extraHeaders?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${publicAnonKey}`,
    'Content-Type': 'application/json',
    ...extraHeaders,
  };

  const userToken = await getUserAccessToken();
  if (userToken) {
    headers['X-User-Token'] = userToken;
  }
  return headers;
}

/**
 * Build headers for a server API call.
 * Always includes Authorization with the anon key (for the gateway).
 * Adds X-User-Token when a session is available.
 */
export async function getServerHeaders(extraHeaders?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${publicAnonKey}`,
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    ...extraHeaders,
  };

  const userToken = await getUserAccessToken();
  if (!headers['X-User-Token'] && userToken) {
    headers['X-User-Token'] = userToken;
  }

  const appTok = (_inMemoryAppSessionToken && _inMemoryAppSessionToken.startsWith('hs1.'))
    ? _inMemoryAppSessionToken
    : readStoredAppSessionToken();
  if (appTok && !_inMemoryAppSessionToken) {
    _inMemoryAppSessionToken = appTok;
  }
  if (!headers['X-App-Session'] && appTok) {
    headers['X-App-Session'] = appTok;
  }

  return headers;
}