/**
 * Fleet Complete Telemetry Integration Module
 * Authenticates against Fleet Complete API and retrieves exact live coordinates from the Fleet Complete database.
 */
import crypto from 'crypto';
import {
  loadSystemVariables,
  registerSystemVarCacheInvalidator,
} from '../../api/_lib/secureEnvHelper.js';

export interface FleetVehicleTelemetry {
  id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  speed: number;
  heading: number;
  timestamp: string;
  ignitionStatus: 'ON' | 'OFF' | 'IDLING' | 'UNKNOWN';
  idlingMins: number;
  driver?: string;
  hardwareId?: string;
  vin?: string;
  licensePlate?: string;
  make?: string;
  model?: string;
  year?: number;
  rawGps?: any;
}

export interface TelemetrySyncResult {
  success: boolean;
  vehicles: FleetVehicleTelemetry[];
  source: 'fleet_complete' | 'database_fallback';
  isStale?: boolean;
  fleetId?: string | null;
  userId?: string | null;
  timestamp: string;
  warning?: string;
  error?: string;
}

interface TokenCache {
  accessToken: string | null;
  expiresAt: number;
  fleetId: string | null;
  userId: string | null;
  lastLoginAttempt: number;
  lastError: string | null;
  credentialFingerprint: string;
}

let cachedTokens: TokenCache = {
  accessToken: null,
  expiresAt: 0,
  fleetId: null,
  userId: null,
  lastLoginAttempt: 0,
  lastError: null,
  credentialFingerprint: '',
};

let inFlightTokenPromise: Promise<{
  accessToken: string | null;
  fleetId: string | null;
  userId: string | null;
  error?: string | null;
}> | null = null;

let inFlightPositionsPromise: Promise<{
  success: boolean;
  vehicles: FleetVehicleTelemetry[];
  fleetId: string | null;
  userId: string | null;
  source: 'fleet_complete' | 'database_fallback';
  isAuthError?: boolean;
  error?: string | null;
}> | null = null;

export function invalidateFleetCompleteTokenCache(): void {
  cachedTokens = {
    accessToken: null,
    expiresAt: 0,
    fleetId: null,
    userId: null,
    lastLoginAttempt: 0,
    lastError: null,
    credentialFingerprint: '',
  };
}

registerSystemVarCacheInvalidator(invalidateFleetCompleteTokenCache);

export const LAST_KNOWN_FLEET_COMPLETE_LOCATIONS: FleetVehicleTelemetry[] = [];

function buildCredentialFingerprint(parts: {
  username?: string;
  password?: string;
  apiUrl?: string;
  apiKey?: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      `${parts.username || ''}|${parts.password || ''}|${parts.apiUrl || ''}|${parts.apiKey || ''}`
    )
    .digest('hex')
    .slice(0, 16);
}

/**
 * Validates or retrieves active Fleet Complete Bearer Token & Fleet / User identifiers
 */
export async function getValidToken(
  credentialsSupplier?: () => Promise<{
    username?: string;
    password?: string;
    apiUrl?: string;
    apiKey?: string;
    accessToken?: string;
    client_secret?: string;
    client_id?: string;
    fleet_id?: string;
    user_id?: string;
  }>,
  forceRefresh = false,
  organizationId: string | null = null,
  req: any = null
): Promise<{ accessToken: string | null; fleetId: string | null; userId: string | null; error?: string | null }> {
  if (inFlightTokenPromise && !forceRefresh) {
    return inFlightTokenPromise;
  }

  const run = async (): Promise<{
    accessToken: string | null;
    fleetId: string | null;
    userId: string | null;
    error?: string | null;
  }> => {
    const now = Date.now();
    const creds = credentialsSupplier ? await credentialsSupplier() : {};
    let sysVars: Record<string, string> = {};
    try {
      const loaded = await loadSystemVariables({
        organizationId,
        req,
        forceRefresh,
      });
      sysVars = loaded?.vars || {};
    } catch {}

    const parseOrgUuid = (url?: string): string => {
      if (!url) return '';
      try {
        return new URL(url).searchParams.get('org_uuid') || '';
      } catch {
        return '';
      }
    };

    const configuredFleetId =
      (creds as any).fleet_id ||
      sysVars.FLEET_COMPLETE_ORG_UUID ||
      sysVars.FLEET_COMPLETE_FLEET_ID ||
      process.env.FLEET_COMPLETE_ORG_UUID ||
      process.env.FLEET_COMPLETE_FLEET_ID ||
      parseOrgUuid(sysVars.FLEET_COMPLETE_URL || process.env.FLEET_COMPLETE_URL) ||
      null;

    const configuredUserId =
      (creds as any).user_id ||
      sysVars.FLEET_COMPLETE_USER_ID ||
      process.env.FLEET_COMPLETE_USER_ID ||
      null;

    const cipherSecret = String(
      sysVars.TELEMATICS_ENCRYPTION_SECRET ||
        sysVars.SESSION_SECRET ||
        process.env.TELEMATICS_ENCRYPTION_SECRET ||
        process.env.SESSION_SECRET ||
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY ||
        process.env.__PROSPACES_RUNTIME_SECRET ||
        ''
    ).trim();

    const resolveSecret = (secret: string): string => {
      if (!secret || secret === 'test_secret' || secret === '••••••••••••') return '';
      if (secret.includes(':') && secret.length > 32 && /^[0-9a-f]{32}:/i.test(secret)) {
        if (!cipherSecret) return '';
        try {
          const parts = secret.split(':');
          if (parts.length === 2) {
            const iv = Buffer.from(parts[0], 'hex');
            const encryptedText = Buffer.from(parts[1], 'hex');
            const key = crypto.scryptSync(cipherSecret, 'prospaces-telematics', 32);
            const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
            const decrypted = Buffer.concat([decipher.update(encryptedText), decipher.final()]);
            const out = decrypted.toString('utf8');
            if (out && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(out)) return out;
          }
        } catch (_) {}
        return '';
      }
      return secret;
    };

    const sysUser =
      sysVars.FLEET_COMPLETE_USERNAME ||
      sysVars.FLEET_COMPLETE_USER ||
      sysVars.FLEETCOMPLETE_USERNAME ||
      sysVars.FLEETCOMPLETE_USER ||
      process.env.FLEET_COMPLETE_USERNAME ||
      process.env.FLEET_COMPLETE_USER ||
      '';
    const sysPass =
      sysVars.FLEET_COMPLETE_PASSWORD ||
      sysVars.FLEET_COMPLETE_PASS ||
      sysVars.FLEETCOMPLETE_PASSWORD ||
      sysVars.FLEETCOMPLETE_PASS ||
      process.env.FLEET_COMPLETE_PASSWORD ||
      process.env.FLEET_COMPLETE_PASS ||
      '';
    const sysApiKey =
      sysVars.FLEET_COMPLETE_API_KEY ||
      sysVars.FLEETCOMPLETE_API_KEY ||
      process.env.FLEET_COMPLETE_API_KEY ||
      '';

    const username = String(sysUser || creds.username || (creds as any).client_id || '').trim();
    const rawPass = String(sysPass || creds.password || (creds as any).client_secret || '').trim();
    const password = resolveSecret(rawPass) || sysPass || '';

    const rawApiKey = String(sysApiKey || (creds as any).apiKey || '').trim();
    const apiKey = resolveSecret(rawApiKey) || sysApiKey || '';

    const tokenUrl =
      sysVars.FLEET_COMPLETE_TOKEN_URL ||
      sysVars.FLEET_COMPLETE_API_URL ||
      ((sysVars.FLEET_COMPLETE_URL && /token|oauth/i.test(sysVars.FLEET_COMPLETE_URL))
        ? sysVars.FLEET_COMPLETE_URL
        : '') ||
      creds.apiUrl ||
      (creds as any).api_url ||
      process.env.FLEET_COMPLETE_API_URL ||
      'https://api.fleetcomplete.com/login/token';

    const graphqlUrl =
      sysVars.FLEET_COMPLETE_GRAPHQL_URL ||
      process.env.FLEET_COMPLETE_GRAPHQL_URL ||
      'https://api.fleetcomplete.com/graphql';

    const fingerprint = buildCredentialFingerprint({ username, password, apiUrl: tokenUrl, apiKey });
    if (cachedTokens.credentialFingerprint && cachedTokens.credentialFingerprint !== fingerprint) {
      invalidateFleetCompleteTokenCache();
    }
    cachedTokens.credentialFingerprint = fingerprint;

    // Return cached Bearer token if valid and not expired
    if (!forceRefresh && cachedTokens.accessToken && cachedTokens.expiresAt > now + 60 * 1000) {
      return {
        accessToken: cachedTokens.accessToken,
        fleetId: cachedTokens.fleetId || configuredFleetId,
        userId: cachedTokens.userId || configuredUserId,
        error: cachedTokens.lastError,
      };
    }

    // Check supplied connection access_token only if credentials match
    const suppliedToken = resolveSecret(String((creds as any).accessToken || '')) || '';
    if (!forceRefresh && suppliedToken && suppliedToken.split('.').length === 3) {
      try {
        const payload = JSON.parse(Buffer.from(suppliedToken.split('.')[1], 'base64').toString('utf8'));
        if (!payload?.exp || payload.exp * 1000 > now + 60 * 1000) {
          cachedTokens.accessToken = suppliedToken.replace(/^Bearer\s+/i, '').trim();
          cachedTokens.expiresAt = payload?.exp ? payload.exp * 1000 : now + 20 * 60 * 1000;
          return {
            accessToken: cachedTokens.accessToken,
            fleetId: cachedTokens.fleetId || configuredFleetId,
            userId: cachedTokens.userId || configuredUserId,
            error: null,
          };
        }
      } catch {}
    }

    // Backoff on repeated failed logins to respect Fleet Complete auth rate limits (locks at 3 attempts)
    const lastAttemptDelta = now - (cachedTokens.lastLoginAttempt || 0);
    if (!forceRefresh && lastAttemptDelta < 65000 && cachedTokens.lastLoginAttempt > 0 && !cachedTokens.accessToken) {
      const jwtFallback = apiKey && apiKey.split('.').length === 3 ? apiKey.replace(/^Bearer\s+/i, '').trim() : null;
      return {
        accessToken: jwtFallback,
        fleetId: cachedTokens.fleetId || configuredFleetId,
        userId: cachedTokens.userId || configuredUserId,
        error: cachedTokens.lastError,
      };
    }

    // Obtain fresh OAuth/password token using configured System Variable credentials
    let lastError: string | null = null;
    if (username && password) {
      cachedTokens.lastLoginAttempt = now;
      try {
        const res = await fetch(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'password',
            username,
            password,
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (res.ok) {
          const data = await res.json();
          const token = data.access_token || data.token || data.bearer_token;
          if (token) {
            const cleanToken = String(token).replace(/^Bearer\s+/i, '').trim();
            cachedTokens.accessToken = cleanToken;
            cachedTokens.expiresAt = now + (data.expires_in || 3600) * 1000;
            cachedTokens.lastError = null;

            try {
              const userRes = await fetch(graphqlUrl, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${cleanToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ query: 'query { getUserInfo { userName userId fleetName fleetId } }' }),
                signal: AbortSignal.timeout(6000),
              });

              if (userRes.ok) {
                const uJson = await userRes.json();
                const uList = uJson.data?.getUserInfo;
                const uInfo = Array.isArray(uList)
                  ? (uList.find((u: any) => u.fleetName && String(u.fleetName).toLowerCase().includes('national')) ||
                    uList.find((u: any) => u.fleetName && !String(u.fleetName).includes('DO NOT USE')) ||
                    uList[0])
                  : uList;
                if (uInfo) {
                  if (uInfo.fleetId) cachedTokens.fleetId = uInfo.fleetId;
                  if (uInfo.userId) cachedTokens.userId = uInfo.userId;
                }
              }
            } catch (_) {}

            return {
              accessToken: cleanToken,
              fleetId: cachedTokens.fleetId || configuredFleetId,
              userId: cachedTokens.userId || configuredUserId,
              error: null,
            };
          }
        } else {
          let detail = '';
          try {
            const txt = await res.text();
            if (/invalid_grant|invalid user credentials/i.test(txt)) {
              detail = `Fleet Complete rejected login for "${username}" (401 invalid_grant: Invalid user credentials). Update FLEET_COMPLETE_USERNAME / FLEET_COMPLETE_PASSWORD in Settings > System Variables.`;
            } else if (res.status === 429) {
              detail = 'Fleet Complete rate limit reached (429). Retrying automatically after cooldown.';
            } else {
              detail = `Fleet Complete token endpoint returned HTTP ${res.status}.`;
            }
          } catch {
            detail = `Fleet Complete token endpoint returned HTTP ${res.status}.`;
          }
          lastError = detail;
          cachedTokens.lastError = detail;
        }
      } catch (e: any) {
        const isTimeout =
          e?.name === 'TimeoutError' ||
          e?.message?.includes('timeout') ||
          e?.name === 'AbortError' ||
          e?.message?.includes('aborted');
        lastError = isTimeout
          ? 'Fleet Complete authentication request timed out.'
          : (e?.message || 'Fleet Complete authentication request failed.');
        cachedTokens.lastError = lastError;
      }
    } else {
      lastError = 'Fleet Complete credentials are not configured in Settings > System Variables.';
    }

    // Fallback to explicit JWT token stored in apiKey if valid
    if (!cachedTokens.accessToken && apiKey) {
      const cleanApiKey = apiKey.replace(/^Bearer\s+/i, '').trim();
      if (cleanApiKey.split('.').length === 3 || cleanApiKey.length > 40) {
        cachedTokens.accessToken = cleanApiKey;
        cachedTokens.expiresAt = now + 3600 * 1000;
      }
    }

    return {
      accessToken: cachedTokens.accessToken,
      fleetId: cachedTokens.fleetId || configuredFleetId,
      userId: cachedTokens.userId || configuredUserId,
      error: cachedTokens.accessToken ? null : (lastError || cachedTokens.lastError),
    };
  };

  inFlightTokenPromise = run().finally(() => {
    inFlightTokenPromise = null;
  });
  return inFlightTokenPromise;
}

function normalizeFcGraphqlVehicles(rawList: any[]): FleetVehicleTelemetry[] {
  return rawList
    .filter((v: any) => v.name && v.name.trim() !== '' && !v.name.includes('[CANCELLED]') && v.name !== 'CANCELLED')
    .map((v: any) => {
      const latest = v.latestData || {};
      const gps = latest.gps || {};
      const canBus = latest.canBus || {};
      const ignition = latest.ignition || {};
      const odo = latest.odometer || {};
      const addr = latest.address || {};

      const parsedTimestamp = typeof latest.timestamp === 'number'
        ? latest.timestamp
        : (latest.timestamp ? new Date(latest.timestamp).getTime() : 0);
      const rawTimestamp = parsedTimestamp > 0 && parsedTimestamp < 1e12
        ? parsedTimestamp * 1000
        : parsedTimestamp;
      const timestamp = rawTimestamp > 0 && !isNaN(rawTimestamp)
        ? new Date(rawTimestamp).toISOString()
        : (typeof latest.timestamp === 'string' && latest.timestamp.trim() !== '' ? latest.timestamp : new Date().toISOString());

      const lat = typeof gps.latitude === 'number' ? gps.latitude : null;
      const lng = typeof gps.longitude === 'number' ? gps.longitude : null;
      const heading = typeof gps.direction === 'number' ? Math.round(gps.direction) : 0;
      const engineIdleTime = typeof canBus.engineIdleTime === 'number' ? canBus.engineIdleTime : 0;
      const idlingMins = Math.floor(engineIdleTime / 60);

      let speed = 0;
      let ignitionStatus: 'ON' | 'OFF' | 'IDLING' | 'UNKNOWN' = 'OFF';

      const rawGpsSpeed =
        typeof gps.speed === 'number' && !isNaN(gps.speed)
          ? Math.max(0, Math.min(135, Math.round(gps.speed)))
          : 0;
      const isEngineOn = ignition.engineStatus === true;

      if (rawGpsSpeed >= 5 || (isEngineOn && rawGpsSpeed >= 3)) {
        speed = rawGpsSpeed;
        ignitionStatus = 'ON';
      } else if (isEngineOn || (rawGpsSpeed > 0 && rawGpsSpeed < 5)) {
        speed = rawGpsSpeed;
        ignitionStatus = 'IDLING';
      } else {
        speed = 0;
        ignitionStatus = 'OFF';
      }

      return {
        id: String(v.id || v.name),
        name: String(v.name || v.id),
        lat,
        lng,
        speed,
        heading,
        timestamp,
        ignitionStatus,
        idlingMins,
        hardwareId: String(v.id),
        vin: v.vin || undefined,
        licensePlate: v.licensePlate || undefined,
        make: v.make || undefined,
        model: v.model || undefined,
        year: v.year || undefined,
        rawGps: {
          ...gps,
          odometer: odo?.value,
          address: addr?.address,
          city: addr?.city,
          region: addr?.region,
          vin: v.vin,
          plate: v.licensePlate,
          make: v.make,
          model: v.model,
          year: v.year,
          rawVehicle: v,
        },
      };
    });
}

/**
 * Primary function to fetch live vehicle telemetry from Fleet Complete database using active token
 */
export async function getVehiclePositions(
  credentialsSupplier?: () => Promise<{
    username?: string;
    password?: string;
    apiUrl?: string;
    apiKey?: string;
    accessToken?: string;
    fleet_id?: string;
    user_id?: string;
  }>,
  retryCount = 0,
  organizationId: string | null = null,
  req: any = null
): Promise<{
  success: boolean;
  vehicles: FleetVehicleTelemetry[];
  fleetId: string | null;
  userId: string | null;
  source: 'fleet_complete' | 'database_fallback';
  isAuthError?: boolean;
  error?: string | null;
}> {
  if (inFlightPositionsPromise && retryCount === 0) {
    return inFlightPositionsPromise;
  }

  const run = async (): Promise<{
    success: boolean;
    vehicles: FleetVehicleTelemetry[];
    fleetId: string | null;
    userId: string | null;
    source: 'fleet_complete' | 'database_fallback';
    isAuthError?: boolean;
    error?: string | null;
  }> => {
    const { accessToken, fleetId, userId, error: tokenErr } = await getValidToken(
      credentialsSupplier,
      retryCount > 0,
      organizationId,
      req
    );

    let sysVars: Record<string, string> = {};
    try {
      const loaded = await loadSystemVariables({ organizationId, req });
      sysVars = loaded?.vars || {};
    } catch {}

    const rawApiKey = String(sysVars.FLEET_COMPLETE_API_KEY || process.env.FLEET_COMPLETE_API_KEY || '').trim();
    const graphqlEndpoint =
      sysVars.FLEET_COMPLETE_GRAPHQL_URL ||
      process.env.FLEET_COMPLETE_GRAPHQL_URL ||
      'https://api.fleetcomplete.com/graphql';
    const restEndpoint =
      sysVars.FLEET_COMPLETE_REST_URL ||
      process.env.FLEET_COMPLETE_REST_URL ||
      'https://api.fleetcomplete.com/v1.0/vehicle/positions';

    let apiError: string | null = tokenErr || null;

    if (accessToken) {
      const cleanToken = accessToken.replace(/^Bearer\s+/i, '').trim();

      const headers: Record<string, string> = {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      };
      if (rawApiKey) headers['x-api-key'] = rawApiKey;
      if (fleetId) headers['fleetid'] = fleetId;
      if (userId) headers['userid'] = userId;

      const query = `
        query {
          getVehicles {
            id
            name
            vin
            licensePlate
            make
            model
            year
            deactivated
            latestData {
              timestamp
              gps {
                latitude
                longitude
                speed
                direction
                altitude
                satellites
              }
              address {
                address
                city
                region
                postalCode
                country
              }
              odometer {
                value
              }
              canBus {
                engineIdleTime
                canEngineCoolantTemperature
              }
              ignition {
                engineStatus
              }
            }
          }
        }
      `;

      try {
        const res = await fetch(graphqlEndpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({ query }),
          signal: AbortSignal.timeout(8000),
        });

        if (res.status === 401 || res.status === 403) {
          if (retryCount < 1) {
            cachedTokens.accessToken = null;
            return getVehiclePositions(credentialsSupplier, retryCount + 1, organizationId, req);
          }
          apiError = `Fleet Complete GraphQL returned HTTP ${res.status}. Verify credentials and permissions.`;
        } else if (res.ok) {
          const json = await res.json();
          const rawList = json.data?.getVehicles;
          if (rawList && Array.isArray(rawList) && rawList.length > 0) {
            const normalized = normalizeFcGraphqlVehicles(rawList);
            return {
              success: true,
              vehicles: normalized,
              fleetId,
              userId,
              source: 'fleet_complete',
              isAuthError: false,
              error: null,
            };
          }
          if (Array.isArray(json.errors) && json.errors.length > 0) {
            apiError = json.errors[0]?.message || 'Fleet Complete GraphQL query returned errors.';
          }
        }
      } catch (err: any) {
        if (!err?.message?.includes('aborted') && !err?.name?.includes('TimeoutError')) {
          apiError = err?.message || 'Fleet Complete GraphQL query failed.';
        }
      }

      // Fallback to Fleet Complete REST vehicle/positions endpoint
      try {
        const restRes = await fetch(restEndpoint, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(8000),
        });
        if (restRes.ok) {
          const restData = await restRes.json();
          const list = Array.isArray(restData) ? restData : (restData.positions || restData.vehicles || []);
          if (Array.isArray(list) && list.length > 0) {
            const normalized: FleetVehicleTelemetry[] = list.map((item: any, idx: number) => {
              const timestampValue = item.timestamp || item.dateTime;
              const parsedTimestamp = typeof timestampValue === 'number'
                ? timestampValue
                : (timestampValue ? new Date(timestampValue).getTime() : 0);
              const rawTimestamp = parsedTimestamp > 0 && parsedTimestamp < 1e12
                ? parsedTimestamp * 1000
                : parsedTimestamp;
              const timestamp = rawTimestamp > 0 && !isNaN(rawTimestamp)
                ? new Date(rawTimestamp).toISOString()
                : new Date().toISOString();
              const lat = typeof item.latitude === 'number' ? item.latitude : (typeof item.lat === 'number' ? item.lat : null);
              const lng = typeof item.longitude === 'number' ? item.longitude : (typeof item.lng === 'number' ? item.lng : null);
              const speed = typeof item.speed === 'number' ? Math.max(0, Math.min(135, Math.round(item.speed))) : 0;
              const ignRaw = String(item.ignition ?? item.engineStatus ?? '').toUpperCase();
              const ignitionStatus: 'ON' | 'OFF' | 'IDLING' | 'UNKNOWN' =
                speed >= 3 ? 'ON' : (ignRaw === 'ON' || ignRaw === 'IDLE' || item.ignition === true ? 'IDLING' : 'OFF');

              return {
                id: String(item.id || item.vehicleId || `FC-${idx + 1}`),
                name: String(item.name || item.vehicleName || item.id || `Unit #${idx + 1}`),
                lat,
                lng,
                speed,
                heading: typeof item.direction === 'number' ? Math.round(item.direction) : (item.heading || 0),
                timestamp,
                ignitionStatus,
                idlingMins: item.idlingTime || 0,
                vin: item.vin || undefined,
                licensePlate: item.licensePlate || item.plate || undefined,
                rawGps: item,
              };
            });
            return {
              success: true,
              vehicles: normalized,
              fleetId,
              userId,
              source: 'fleet_complete',
              isAuthError: false,
              error: null,
            };
          }
        }
      } catch {}
    }

    return {
      success: false,
      vehicles: [],
      fleetId: fleetId || cachedTokens.fleetId || null,
      userId: userId || cachedTokens.userId || null,
      source: 'database_fallback',
      isAuthError: !accessToken || Boolean(tokenErr),
      error: apiError || (!accessToken ? 'Fleet Complete token could not be acquired.' : null),
    };
  };

  if (retryCount === 0) {
    inFlightPositionsPromise = run().finally(() => {
      inFlightPositionsPromise = null;
    });
    return inFlightPositionsPromise;
  }
  return run();
}
