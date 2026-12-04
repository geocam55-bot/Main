import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const FALLBACK_SUPABASE_URL = 'https://usorqldwroecyxucmtuw.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVzb3JxbGR3cm9lY3l4dWNtdHV3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjI2NjI2NzksImV4cCI6MjA3ODIzODY3OX0.cpSQZHkDI_yod4HSPsjUIhwSkkJX98PVJ7HjTe0i6qM';

export const APP_SESSION_COOKIE_NAME = 'prospaces_app_session';
export const SUPER_ADMIN_HASH_KEY = '__PROSPACES_SUPERADMIN_HASH__';

export const SECURE_ENV_DDL = `
CREATE TABLE IF NOT EXISTS public.app_env_vars (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key TEXT UNIQUE NOT NULL,
    value TEXT NOT NULL,
    description TEXT,
    updated_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.app_env_vars ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated or service role to manage app_env_vars" ON public.app_env_vars;
CREATE POLICY "Allow authenticated or service role to manage app_env_vars" ON public.app_env_vars
    FOR ALL USING (auth.role() = 'service_role' OR auth.role() = 'authenticated')
    WITH CHECK (auth.role() = 'service_role' OR auth.role() = 'authenticated');

CREATE TABLE IF NOT EXISTS public.tenant_env_vars (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    description TEXT,
    updated_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT tenant_env_vars_org_key_unique UNIQUE (organization_id, key)
);
ALTER TABLE public.tenant_env_vars ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated or service role to manage tenant_env_vars" ON public.tenant_env_vars;
CREATE POLICY "Allow authenticated or service role to manage tenant_env_vars" ON public.tenant_env_vars
    FOR ALL USING (auth.role() = 'service_role' OR auth.role() = 'authenticated')
    WITH CHECK (auth.role() = 'service_role' OR auth.role() = 'authenticated');
`;

export const SUPER_ADMIN_EMAILS = new Set([
  'superadmin@prospaces.com',
  'george.campbell@prospaces.com',
  'geocam55@gmail.com',
]);

function cleanEnv(val) {
  return String(val || '')
    .trim()
    .replace(/^['"\s]+|['"\s]+$/g, '');
}

const DEFAULT_ORG_CANONICAL_ID = '34638283-7b3d-47e2-bec8-a9e600e28c4a';
const SYSTEM_VARS_CACHE_TTL_MS = 30 * 1000;
const AUTH_SNAPSHOT_TTL_MS = 15 * 60 * 1000;
const systemVarsCache = new Map();
const authSystemSnapshots = new Map();
const cacheInvalidators = new Set();

export function registerSystemVarCacheInvalidator(fn) {
  if (typeof fn === 'function') {
    cacheInvalidators.add(fn);
  }
}

export function invalidateSystemVariablesCache() {
  systemVarsCache.clear();
  authSystemSnapshots.clear();
  for (const fn of cacheInvalidators) {
    try {
      fn();
    } catch {}
  }
}

export function getOrgIdCandidates(organizationId) {
  const raw = cleanEnv(organizationId);
  if (!raw) return [];
  const lower = raw.toLowerCase();
  if (
    [
      DEFAULT_ORG_CANONICAL_ID,
      'rona_atlantic',
      'org_001',
      'system-admin-tenant',
      'default-org',
      'default_org',
      'rona-atlantic',
      'rona atlantic',
      'rona',
      'default',
      'prospaces',
      'prospaces-dev',
      'prospaces-prod',
      'agfydicwfv8u0rqr5apc',
    ].includes(lower)
  ) {
    return [raw, DEFAULT_ORG_CANONICAL_ID, 'rona_atlantic', 'org_001'].filter(
      (v, idx, arr) => v && arr.indexOf(v) === idx
    );
  }
  return [raw];
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== 'object') return undefined;
  const lower = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) {
      const val = headers[k];
      return Array.isArray(val) ? val[0] : val;
    }
  }
  return undefined;
}

export function getSupabaseEnv(reqOrToken = null) {
  const supabaseUrl =
    cleanEnv(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) || FALLBACK_SUPABASE_URL;
  const publicAnonKey =
    cleanEnv(
      process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        process.env.SUPABASE_PUBLISHABLE_KEY
    ) || FALLBACK_SUPABASE_ANON_KEY;
  const serviceRoleKey = cleanEnv(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY
  );
  const hasServiceRole = Boolean(serviceRoleKey);

  let effectiveKey = serviceRoleKey || publicAnonKey;
  let bearer = '';
  let globalHeaders = undefined;
  if (!hasServiceRole && reqOrToken) {
    if (typeof reqOrToken === 'string') {
      const candidate = cleanEnv(reqOrToken.replace(/^Bearer\s+/i, ''));
      if (candidate && candidate.split('.').length === 3 && !candidate.startsWith('hs1.') && candidate !== publicAnonKey) {
        bearer = candidate;
      }
    } else if (reqOrToken && typeof reqOrToken === 'object' && reqOrToken.headers) {
      const xTok = cleanEnv(getHeaderCaseInsensitive(reqOrToken.headers, 'x-user-token'));
      const rawAuth = String(getHeaderCaseInsensitive(reqOrToken.headers, 'authorization') || '');
      const authTok = rawAuth.replace(/^Bearer\s+/i, '').trim();
      const candidate =
        (xTok && xTok.split('.').length === 3 && !xTok.startsWith('hs1.') ? xTok : '') ||
        (authTok && authTok !== publicAnonKey && authTok.split('.').length === 3 && !authTok.startsWith('hs1.') ? authTok : '');
      if (candidate) {
        bearer = candidate;
      }
    }
    if (bearer) {
      globalHeaders = { Authorization: `Bearer ${bearer}` };
    }
  }

  const adminClient = createClient(supabaseUrl, effectiveKey, {
    ...(globalHeaders ? { global: { headers: globalHeaders } } : {}),
    auth: { persistSession: false },
  });

  return {
    supabaseUrl,
    publicAnonKey,
    hasServiceRole,
    hasUserAuth: Boolean(bearer),
    adminClient,
  };
}

function getSigningSecret() {
  const configured = cleanEnv(
    process.env.SESSION_SECRET ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.__PROSPACES_RUNTIME_SECRET ||
      globalThis.__prospacesRuntimeSecret
  );
  if (configured) return configured;
  const generated = crypto.randomBytes(32).toString('hex');
  globalThis.__prospacesRuntimeSecret = generated;
  return generated;
}

export function hashPasswordScrypt(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasswordScrypt(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const actualBuf = crypto.scryptSync(String(password), salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function signAppSessionToken(claims, ttlSeconds = 12 * 3600) {
  const secret = getSigningSecret();
  if (!secret) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const payloadObj = {
    ...claims,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `hs1.${payloadB64}.${sigB64}`;
}

export function verifyAppSessionToken(token) {
  const secret = getSigningSecret();
  if (!secret || typeof token !== 'string' || !token.startsWith('hs1.')) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [, payloadB64, sigB64] = parts;
  const expectedB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedB64);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(req) {
  const out = {};
  const raw = req?.headers?.cookie;
  if (!raw || typeof raw !== 'string') return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isSecureHttpsRequest(req) {
  const xfProto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  if (xfProto.includes('https')) return true;
  const origin = String(req?.headers?.origin || '').toLowerCase();
  if (origin.startsWith('https://')) return true;
  if (req?.secure) return true;
  return false;
}

export function setAppSessionCookie(res, token, req, maxAgeSeconds = 12 * 3600) {
  if (!res || !token) return;
  const isHttps = isSecureHttpsRequest(req);
  const attrs = isHttps
    ? `Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSeconds}`
    : `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
  const cookieVal = `${APP_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${attrs}`;
  const existing = res.getHeader?.('Set-Cookie');
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieVal]);
  } else if (existing) {
    res.setHeader('Set-Cookie', [String(existing), cookieVal]);
  } else {
    res.setHeader('Set-Cookie', cookieVal);
  }
}

export function clearAppSessionCookie(res, req) {
  if (!res) return;
  const isHttps = isSecureHttpsRequest(req);
  const attrs = isHttps
    ? 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0'
    : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
  res.setHeader('Set-Cookie', `${APP_SESSION_COOKIE_NAME}=; ${attrs}`);
}

export function isCookieCsrfSafe(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req?.headers?.['x-requested-with']) return true;
  const origin = String(req?.headers?.origin || '').trim();
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').trim();
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export function applySecureEnvCorsAndMethodGuard(req, res, allowedMethods = ['POST', 'OPTIONS']) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  const origin = req.headers?.origin;
  if (origin && /^https?:\/\//i.test(String(origin))) {
    res.setHeader('Access-Control-Allow-Origin', String(origin));
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', allowedMethods.join(', '));
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-User-Token, X-App-Session, X-Organization-Id, X-Requested-With, Accept'
  );

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return false;
  }

  if (!allowedMethods.includes(req.method)) {
    res.status(405).json({
      success: false,
      error: `Method ${req.method} not allowed.`,
    });
    return false;
  }

  return true;
}

export function parseJsonBody(req) {
  if (!req || req.body == null) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? req.body : {};
}

export function normalizeEnvScope(rawScope) {
  const s = String(rawScope || 'system').trim().toLowerCase();
  if (s === 'system' || s === 'tenant') return s;
  return null;
}

export function normalizeEnvKey(rawKey) {
  const cleaned = String(rawKey || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_');
  if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function normalizeOrgId(rawOrgId) {
  const cleaned = String(rawOrgId || '').trim();
  if (!cleaned || cleaned.length > 128) return '';
  return cleaned;
}

export function isSuperAdminRoleOrEmail(role, email) {
  const e = String(email || '').toLowerCase().trim();
  if (SUPER_ADMIN_EMAILS.has(e) || e.includes('superadmin')) return true;
  const r = String(role || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (r === 'super_admin' || r === 'superadmin' || r === 'admin') return true;
  return false;
}

export function isAdminRole(role) {
  const r = String(role || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  return r === 'super_admin' || r === 'superadmin' || r === 'admin';
}

export async function getClaimedSuperAdminRecord(adminClient) {
  try {
    const { data, error } = await adminClient
      .from('app_env_vars')
      .select('value')
      .eq('key', SUPER_ADMIN_HASH_KEY)
      .maybeSingle();
    if (error || !data?.value) return null;
    const parsed = JSON.parse(String(data.value));
    if (parsed && typeof parsed.hash === 'string' && parsed.hash.startsWith('scrypt:')) {
      return parsed;
    }
  } catch {}
  return null;
}

export async function saveClaimedSuperAdminRecord(adminClient, email, password) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const payload = JSON.stringify({
    email: normalizedEmail,
    hash: hashPasswordScrypt(password),
    updatedAt: new Date().toISOString(),
  });
  const row = {
    key: SUPER_ADMIN_HASH_KEY,
    value: payload,
    description: 'Internal Super Admin credential hash',
    updated_at: new Date().toISOString(),
  };

  let { error } = await adminClient.from('app_env_vars').upsert(row, { onConflict: 'key' });
  if (error && isMissingTableError(error)) {
    const ok = await tryAutoProvisionTables(adminClient);
    if (ok) {
      ({ error } = await adminClient.from('app_env_vars').upsert(row, { onConflict: 'key' }));
    }
  }
  if (error) {
    return { success: false, error: error.message || 'Could not save credential record.' };
  }
  return { success: true };
}

export async function authenticateSecureEnvCaller(req) {
  const { supabaseUrl, publicAnonKey, hasServiceRole, adminClient } = getSupabaseEnv();

  const getHeader = (name) => {
    const lower = name.toLowerCase();
    for (const k of Object.keys(req.headers || {})) {
      if (k.toLowerCase() === lower) {
        const val = req.headers[k];
        return Array.isArray(val) ? val[0] : val;
      }
    }
    return undefined;
  };

  const headerAppSession = String(getHeader('x-app-session') || '').trim();
  const xUserToken = String(getHeader('x-user-token') || '').trim();
  const rawAuth = getHeader('authorization') || '';
  const bearerAuth =
    typeof rawAuth === 'string' && rawAuth.startsWith('Bearer ') ? rawAuth.slice(7).trim() : '';

  const cookieSession = parseCookies(req)[APP_SESSION_COOKIE_NAME] || '';
  const explicitAppTokens = [
    headerAppSession,
    xUserToken.startsWith('hs1.') ? xUserToken : '',
    bearerAuth.startsWith('hs1.') ? bearerAuth : '',
  ]
    .map((t) => String(t || '').trim())
    .filter((t) => t.startsWith('hs1.'));

  const appTokensToCheck = [...explicitAppTokens];
  if (cookieSession.startsWith('hs1.') && isCookieCsrfSafe(req)) {
    appTokensToCheck.push(cookieSession);
  }

  const candidateTokens = [
    xUserToken,
    bearerAuth && bearerAuth !== publicAnonKey ? bearerAuth : '',
  ]
    .map((t) => String(t || '').trim())
    .filter((t) => t.split('.').length === 3 && !t.startsWith('admin-fallback-token-') && !t.startsWith('hs1.'));

  const resolveOptionalUserScopedDb = async () => {
    if (hasServiceRole || candidateTokens.length === 0) {
      return { dbClient: adminClient, hasValidUserJwt: false };
    }
    for (const tok of candidateTokens) {
      try {
        const { data: uData, error: uErr } = await adminClient.auth.getUser(tok);
        if (!uErr && uData?.user) {
          const userScopedClient = createClient(supabaseUrl, publicAnonKey, {
            global: { headers: { Authorization: `Bearer ${tok}` } },
            auth: { persistSession: false },
          });
          return { dbClient: userScopedClient, hasValidUserJwt: true };
        }
      } catch {}
    }
    return { dbClient: adminClient, hasValidUserJwt: false };
  };

  for (const appToken of appTokensToCheck) {
    const claims = verifyAppSessionToken(appToken);
    if (claims && claims.sub) {
      const role = String(claims.role || 'standard_user');
      const email = String(claims.email || '').toLowerCase().trim();
      const organizationId = claims.organizationId ? String(claims.organizationId) : null;
      const { dbClient: scopedDb, hasValidUserJwt } = await resolveOptionalUserScopedDb();
      return {
        error: null,
        status: 200,
        userId: String(claims.sub),
        userEmail: email,
        userRole: role,
        isSuperAdmin: isSuperAdminRoleOrEmail(role, email),
        isAdmin: isAdminRole(role) || isSuperAdminRoleOrEmail(role, email),
        organizationId,
        dbClient: scopedDb,
        adminClient,
        hasServiceRole,
        hasValidUserJwt,
        isAppSession: true,
      };
    }
  }

  for (const token of candidateTokens) {
    const { data: authData, error: authErr } = await adminClient.auth.getUser(token);
    if (authErr || !authData?.user) continue;

    const user = authData.user;
    const userId = user.id;
    const userEmail = String(user.email || '').toLowerCase().trim();

    const userScopedClient = createClient(supabaseUrl, publicAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const dbClient = hasServiceRole ? adminClient : userScopedClient;

    let userRole = String(user.user_metadata?.role || '');
    let organizationId = user.user_metadata?.organization_id
      ? String(user.user_metadata.organization_id)
      : user.user_metadata?.organizationId
        ? String(user.user_metadata.organizationId)
        : null;

    try {
      const { data: profile } = await dbClient
        .from('profiles')
        .select('role, organization_id')
        .eq('id', userId)
        .maybeSingle();
      if (profile) {
        if (profile.role) userRole = String(profile.role);
        if (profile.organization_id) organizationId = String(profile.organization_id);
      }
    } catch {}

    if (!organizationId || !userRole) {
      try {
        const { data: membership } = await dbClient
          .from('organization_members')
          .select('organization_id, role')
          .eq('user_id', userId)
          .limit(1)
          .maybeSingle();
        if (membership) {
          if (!userRole && membership.role) userRole = String(membership.role);
          if (!organizationId && membership.organization_id) {
            organizationId = String(membership.organization_id);
          }
        }
      } catch {}
    }

    if (!organizationId || !userRole) {
      try {
        const { data: kvUser } = await adminClient
          .from('kv_store_8405be07')
          .select('value')
          .eq('key', `user:${userId}`)
          .maybeSingle();
        if (kvUser?.value && typeof kvUser.value === 'object') {
          if (!userRole && kvUser.value.role) userRole = String(kvUser.value.role);
          if (!organizationId && (kvUser.value.organizationId || kvUser.value.organization_id)) {
            organizationId = String(kvUser.value.organizationId || kvUser.value.organization_id);
          }
        }
      } catch {}
    }

    if ((!userRole || userRole === 'standard_user') && SUPER_ADMIN_EMAILS.has(userEmail)) {
      userRole = 'super_admin';
    }

    return {
      error: null,
      status: 200,
      userId,
      userEmail,
      userRole: userRole || 'standard_user',
      isSuperAdmin: isSuperAdminRoleOrEmail(userRole || 'standard_user', userEmail),
      isAdmin: isAdminRole(userRole) || isSuperAdminRoleOrEmail(userRole, userEmail),
      organizationId,
      dbClient,
      adminClient,
      hasServiceRole,
    };
  }

  return {
    error: 'Authentication required. Please sign in again to manage environment variables.',
    status: 401,
  };
}

export function authorizeScopeAccess(ctx, scope, requestedOrgId) {
  if (scope === 'system') {
    if (!ctx.isSuperAdmin) {
      return {
        allowed: false,
        status: 403,
        error: 'Forbidden: Super Admin privileges are required to manage system variables.',
      };
    }
    return { allowed: true, organizationId: null };
  }

  if (!ctx.isAdmin) {
    return {
      allowed: false,
      status: 403,
      error: 'Forbidden: Admin privileges are required to manage tenant variables.',
    };
  }

  const orgId = normalizeOrgId(requestedOrgId || ctx.organizationId);
  if (!orgId) {
    return {
      allowed: false,
      status: 400,
      error: 'organizationId is required for tenant variables.',
    };
  }

  if (!ctx.isSuperAdmin && ctx.organizationId && ctx.organizationId !== orgId) {
    return {
      allowed: false,
      status: 403,
      error: 'Forbidden: Cannot access variables belonging to another organization.',
    };
  }

  return { allowed: true, organizationId: orgId };
}

export function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    /does not exist|Could not find the table/i.test(msg)
  );
}

export async function tryAutoProvisionTables(client) {
  try {
    const { error } = await client.rpc('exec_sql', { sql: SECURE_ENV_DDL });
    return !error;
  } catch {
    return false;
  }
}

export function syncRuntimeEnvIfNeeded(key, value) {
  const cleanKey = String(key || '').trim().toUpperCase();
  const strVal = value === undefined || value === null ? '' : String(value).trim();

  if (cleanKey === 'GOOGLE_MAPS_MAP_ID' || cleanKey === 'VITE_GOOGLE_MAPS_MAP_ID' || cleanKey === 'MAPS_MAP_ID') {
    if (strVal) {
      process.env.GOOGLE_MAPS_MAP_ID = strVal;
      process.env.VITE_GOOGLE_MAPS_MAP_ID = strVal;
    } else {
      delete process.env.GOOGLE_MAPS_MAP_ID;
      delete process.env.VITE_GOOGLE_MAPS_MAP_ID;
    }
    return;
  }

  if (cleanKey === 'TOMTOM_API_KEY' || cleanKey === 'FLEET_TOMTOM_API_KEY' || cleanKey === 'VITE_TOMTOM_API_KEY') {
    if (strVal) {
      process.env.TOMTOM_API_KEY = strVal;
      process.env.FLEET_TOMTOM_API_KEY = strVal;
    } else {
      delete process.env.TOMTOM_API_KEY;
      delete process.env.FLEET_TOMTOM_API_KEY;
    }
    return;
  }

  if (cleanKey.includes('MAPS') || cleanKey.includes('GOOGLE_MAPS')) {
    if (strVal) {
      process.env.GOOGLE_MAPS_PLATFORM_KEY = strVal;
      process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY = strVal;
      process.env.GOOGLE_MAPS_API_KEY = strVal;
    } else {
      delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      delete process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY;
      delete process.env.GOOGLE_MAPS_API_KEY;
    }
  }
  if (cleanKey === 'GEMINI_API_KEY' || cleanKey === 'GOOGLE_GEMINI_API_KEY' || cleanKey === 'GOOGLE_API_KEY') {
    if (strVal) process.env.GEMINI_API_KEY = strVal;
    else delete process.env.GEMINI_API_KEY;
  }
  if (
    cleanKey.startsWith('FLEET_COMPLETE_') ||
    cleanKey.startsWith('FLEETCOMPLETE_') ||
    cleanKey.includes('SMTP') ||
    cleanKey === 'SESSION_SECRET' ||
    cleanKey === 'TELEMATICS_ENCRYPTION_SECRET' ||
    cleanKey === 'SUPERADMIN_PASSWORD' ||
    cleanKey === 'SUPPORT_EMAIL_ADDRESS'
  ) {
    if (strVal) process.env[cleanKey] = strVal;
    else delete process.env[cleanKey];
  }
}

export async function loadSystemVariables({ organizationId = null, client = null, req = null, forceRefresh = false } = {}) {
  const orgCandidates = getOrgIdCandidates(organizationId);
  const envInfo = getSupabaseEnv(req);
  const isAuthenticatedScope = Boolean(client || envInfo.hasServiceRole || envInfo.hasUserAuth);
  const orgCacheKey = orgCandidates.includes(DEFAULT_ORG_CANONICAL_ID)
    ? DEFAULT_ORG_CANONICAL_ID
    : (orgCandidates[0] || '__global__');
  const fullCacheKey = `${orgCacheKey}:${isAuthenticatedScope ? 'auth' : 'anon'}`;

  const now = Date.now();
  if (!forceRefresh) {
    const cached = systemVarsCache.get(fullCacheKey);
    if (cached && now - cached.timestamp < SYSTEM_VARS_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const sb = client || envInfo.adminClient;
  const systemVars = {};
  const systemVarTimestamps = {};
  const tenantVars = {};
  const tenantVarTimestamps = {};
  let readAppEnvVars = false;
  let readTenantEnvVars = false;

  const parseTimestampMs = (ts) => {
    if (!ts) return 0;
    const ms = Date.parse(String(ts));
    return Number.isFinite(ms) ? ms : 0;
  };

  const assignIfNewerOrEmpty = (target, tsMap, k, v, updatedAt = null) => {
    const key = String(k || '').trim().toUpperCase();
    const val = v === undefined || v === null ? '' : String(v).trim();
    if (!key || key === SUPER_ADMIN_HASH_KEY || !val) return;
    const incomingMs = parseTimestampMs(updatedAt);
    const existingMs = tsMap[key] || 0;
    if (!(key in target) || (incomingMs > 0 && incomingMs >= existingMs)) {
      target[key] = val;
      if (incomingMs > 0) tsMap[key] = incomingMs;
    }
  };

  // 1. Base fallback from kv_store_8405be07 (accessible even when service_role is absent)
  const kvTimestamps = {};
  const kvValues = {};
  try {
    let { data, error } = await sb
      .from('kv_store_8405be07')
      .select('key, value')
      .like('key', 'system_env_var:%');
    if (error && envInfo.hasUserAuth) {
      const anonFallback = createClient(envInfo.supabaseUrl, envInfo.publicAnonKey, { auth: { persistSession: false } });
      ({ data, error } = await anonFallback
        .from('kv_store_8405be07')
        .select('key, value')
        .like('key', 'system_env_var:%'));
    }
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const k = String(row?.value?.key || String(row?.key || '').replace(/^system_env_var:/, '')).trim().toUpperCase();
        kvTimestamps[k] = parseTimestampMs(row?.value?.updated_at);
        if (row?.value?.value !== undefined) kvValues[k] = String(row.value.value).trim();
        assignIfNewerOrEmpty(systemVars, systemVarTimestamps, k, row?.value?.value, row?.value?.updated_at);
      }
    }
  } catch {}

  // 2. system_settings fallback table
  try {
    const { data, error } = await sb
      .from('system_settings')
      .select('setting_key, setting_value, updated_at');
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        assignIfNewerOrEmpty(systemVars, systemVarTimestamps, row?.setting_key, row?.setting_value, row?.updated_at);
      }
    }
  } catch {}

  // 3. Primary global Settings -> System Variables (app_env_vars)
  try {
    const { data, error } = await sb
      .from('app_env_vars')
      .select('key, value, description, updated_at');
    if (!error && Array.isArray(data)) {
      if (data.length > 0 || isAuthenticatedScope) {
        readAppEnvVars = true;
      }
      const appEnvKeys = new Set();
      for (const row of data) {
        const k = String(row?.key || '').trim().toUpperCase();
        if (k) appEnvKeys.add(k);
        const rowMs = parseTimestampMs(row?.updated_at);
        const kvMs = kvTimestamps[k] || 0;
        assignIfNewerOrEmpty(systemVars, systemVarTimestamps, row?.key, row?.value, row?.updated_at);
        if (k && !k.startsWith('__') && row?.value !== undefined && (rowMs > kvMs || (!(k in kvValues) && rowMs >= kvMs))) {
          Promise.resolve(
            sb.from('kv_store_8405be07').upsert({
              key: `system_env_var:${k}`,
              value: {
                key: k,
                value: String(row.value).trim(),
                description: row.description || null,
                updated_at: row.updated_at || new Date().toISOString(),
              },
            })
          ).catch(() => {});
        }
      }

      // If app_env_vars is readable and populated, do not allow deleted keys to resurrect from kv_store_8405be07
      if (data.length > 0) {
        for (const kvKey of Object.keys(kvValues)) {
          if (!kvKey.startsWith('__') && !appEnvKeys.has(kvKey)) {
            delete systemVars[kvKey];
            delete systemVarTimestamps[kvKey];
            Promise.resolve(
              sb.from('kv_store_8405be07').delete().eq('key', `system_env_var:${kvKey}`)
            ).catch(() => {});
          }
        }
      }
    }
  } catch {}

  // 4. Tenant-scoped Settings -> System Variables (tenant_settings & tenant_env_vars)
  if (orgCandidates.length > 0) {
    try {
      const { data, error } = await sb
        .from('tenant_settings')
        .select('organization_id, setting_key, setting_value, updated_at')
        .in('organization_id', orgCandidates);
      if (!error && Array.isArray(data)) {
        for (const targetOrg of [...orgCandidates].reverse()) {
          for (const row of data) {
            if (row?.organization_id === targetOrg) {
              assignIfNewerOrEmpty(tenantVars, tenantVarTimestamps, row?.setting_key, row?.setting_value, row?.updated_at);
            }
          }
        }
      }
    } catch {}

    try {
      const { data, error } = await sb
        .from('tenant_env_vars')
        .select('organization_id, key, value, updated_at')
        .in('organization_id', orgCandidates);
      if (!error && Array.isArray(data)) {
        if (data.length > 0 || isAuthenticatedScope) {
          readTenantEnvVars = true;
        }
        for (const targetOrg of [...orgCandidates].reverse()) {
          for (const row of data) {
            if (row?.organization_id === targetOrg) {
              assignIfNewerOrEmpty(tenantVars, tenantVarTimestamps, row?.key, row?.value, row?.updated_at);
            }
          }
        }
      }
    } catch {}
  }

  // If this call could not read RLS-protected tables (anon server poll / background sync),
  // overlay any authenticated snapshot captured earlier in this runtime process if still fresh.
  if (!readAppEnvVars || (orgCandidates.length > 0 && !readTenantEnvVars)) {
    const snap = authSystemSnapshots.get(orgCacheKey) || authSystemSnapshots.get('__global__');
    if (snap && now - snap.timestamp < AUTH_SNAPSHOT_TTL_MS) {
      if (!readAppEnvVars && snap.systemVars) {
        for (const [k, v] of Object.entries(snap.systemVars)) {
          assignIfNewerOrEmpty(systemVars, systemVarTimestamps, k, v, snap.systemVarTimestamps?.[k]);
        }
      }
      if (orgCandidates.length > 0 && !readTenantEnvVars && snap.tenantVars) {
        for (const [k, v] of Object.entries(snap.tenantVars)) {
          assignIfNewerOrEmpty(tenantVars, tenantVarTimestamps, k, v, snap.tenantVarTimestamps?.[k]);
        }
      }
    }
  } else if (isAuthenticatedScope) {
    authSystemSnapshots.set(orgCacheKey, {
      timestamp: now,
      systemVars: { ...systemVars },
      systemVarTimestamps: { ...systemVarTimestamps },
      tenantVars: { ...tenantVars },
      tenantVarTimestamps: { ...tenantVarTimestamps },
    });
  }

  const vars = { ...systemVars, ...tenantVars };
  if (vars.SESSION_SECRET && !process.env.SESSION_SECRET) {
    process.env.SESSION_SECRET = vars.SESSION_SECRET;
  }
  if (vars.TELEMATICS_ENCRYPTION_SECRET && !process.env.TELEMATICS_ENCRYPTION_SECRET) {
    process.env.TELEMATICS_ENCRYPTION_SECRET = vars.TELEMATICS_ENCRYPTION_SECRET;
  }

  const result = { vars, systemVars, tenantVars };
  systemVarsCache.set(fullCacheKey, { timestamp: now, data: result });
  return result;
}

export async function getSystemVariable(keys, options = {}) {
  const keyList = Array.isArray(keys) ? keys : [keys];
  const { vars } = await loadSystemVariables(options);
  for (const rawKey of keyList) {
    const k = String(rawKey || '').trim().toUpperCase();
    if (!k) continue;
    if (vars[k]) return vars[k];
  }
  for (const rawKey of keyList) {
    const k = String(rawKey || '').trim();
    if (k && process.env[k] && String(process.env[k]).trim()) {
      return String(process.env[k]).trim();
    }
  }
  return '';
}

