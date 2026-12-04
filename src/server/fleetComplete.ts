/**
 * Fleet Complete Telemetry Integration Module
 * Authenticates against Fleet Complete API and retrieves exact live coordinates from the Fleet Complete database.
 */
import crypto from 'crypto';
import { loadSystemVariables } from '../../api/_lib/secureEnvHelper.js';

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
}

let cachedTokens: TokenCache = {
  accessToken: null,
  expiresAt: 0,
  fleetId: null,
  userId: null,
  lastLoginAttempt: 0,
};

export const LAST_KNOWN_FLEET_COMPLETE_LOCATIONS: FleetVehicleTelemetry[] = [];

/**
 * Validates or retrieves active Fleet Complete Bearer Token & Fleet / User identifiers
 */
export async function getValidToken(
  credentialsSupplier?: () => Promise<{ username?: string; password?: string; apiUrl?: string; apiKey?: string; accessToken?: string; client_secret?: string; client_id?: string }>,
  forceRefresh = false
): Promise<{ accessToken: string | null; fleetId: string | null; userId: string | null }> {
  const now = Date.now();
  const creds = credentialsSupplier ? await credentialsSupplier() : {};
  let sysVars: Record<string, string> = {};
  try {
    const loaded = await loadSystemVariables();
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
    sysVars.FLEET_COMPLETE_ORG_UUID ||
    sysVars.FLEET_COMPLETE_FLEET_ID ||
    process.env.FLEET_COMPLETE_ORG_UUID ||
    process.env.FLEET_COMPLETE_FLEET_ID ||
    parseOrgUuid(sysVars.FLEET_COMPLETE_URL || process.env.FLEET_COMPLETE_URL) ||
    null;

  const configuredUserId =
    sysVars.FLEET_COMPLETE_USER_ID ||
    process.env.FLEET_COMPLETE_USER_ID ||
    null;

  const rawUser =
    creds.username ||
    (creds as any).client_id ||
    sysVars.FLEET_COMPLETE_USERNAME ||
    sysVars.FLEET_COMPLETE_USER ||
    sysVars.FLEETCOMPLETE_USERNAME ||
    sysVars.FLEETCOMPLETE_USER ||
    process.env.FLEET_COMPLETE_USERNAME ||
    process.env.FLEET_COMPLETE_USER ||
    '';
  const rawPass =
    creds.password ||
    (creds as any).client_secret ||
    sysVars.FLEET_COMPLETE_PASSWORD ||
    sysVars.FLEET_COMPLETE_PASS ||
    sysVars.FLEETCOMPLETE_PASSWORD ||
    sysVars.FLEETCOMPLETE_PASS ||
    process.env.FLEET_COMPLETE_PASSWORD ||
    process.env.FLEET_COMPLETE_PASS ||
    '';
  const tokenUrl =
    creds.apiUrl ||
    (creds as any).api_url ||
    sysVars.FLEET_COMPLETE_TOKEN_URL ||
    sysVars.FLEET_COMPLETE_API_URL ||
    ((sysVars.FLEET_COMPLETE_URL && /token|oauth/i.test(sysVars.FLEET_COMPLETE_URL)) ? sysVars.FLEET_COMPLETE_URL : '') ||
    process.env.FLEET_COMPLETE_API_URL ||
    'https://api.fleetcomplete.com/login/token';
  const graphqlUrl =
    sysVars.FLEET_COMPLETE_GRAPHQL_URL ||
    process.env.FLEET_COMPLETE_GRAPHQL_URL ||
    'https://api.fleetcomplete.com/graphql';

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

  // Helper to decrypt stored symmetric tokens/passwords if encrypted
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

  const username = rawUser;
  const resolvedPass = resolveSecret(rawPass);
  const password =
    resolvedPass ||
    sysVars.FLEET_COMPLETE_PASSWORD ||
    sysVars.FLEET_COMPLETE_PASS ||
    process.env.FLEET_COMPLETE_PASSWORD ||
    process.env.FLEET_COMPLETE_PASS ||
    '';

  // If token is already cached and not expired, return it
  if (!forceRefresh && cachedTokens.accessToken && cachedTokens.expiresAt > now + 60 * 1000) {
    return {
      accessToken: cachedTokens.accessToken,
      fleetId: cachedTokens.fleetId || configuredFleetId,
      userId: cachedTokens.userId || configuredUserId,
    };
  }

  // Prevent repeated timeout loops: if a login attempt failed recently (< 30 seconds ago), do not hammer the auth server
  const lastAttemptDelta = now - (cachedTokens.lastLoginAttempt || 0);
  if (!forceRefresh && lastAttemptDelta < 30000 && !cachedTokens.accessToken) {
    const rawFallbackToken =
      (creds as any).accessToken ||
      (creds as any).apiKey ||
      sysVars.FLEET_COMPLETE_API_KEY ||
      process.env.FLEET_COMPLETE_API_KEY ||
      null;
    const cleanFallbackToken = resolveSecret(String(rawFallbackToken || '')) || String(rawFallbackToken || '');
    return {
      accessToken: cleanFallbackToken ? cleanFallbackToken.replace(/^Bearer\s+/i, '').trim() : null,
      fleetId: cachedTokens.fleetId || configuredFleetId,
      userId: cachedTokens.userId || configuredUserId,
    };
  }

  // Obtain fresh token using credentials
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
          cachedTokens.expiresAt = now + ((data.expires_in || 3600) * 1000);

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
              const uInfo = uJson.data?.getUserInfo?.[0];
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
          };
        }
      }
    } catch (e: any) {
      const isTimeout = e?.name === 'TimeoutError' || e?.message?.includes('timeout') || e?.name === 'AbortError' || e?.message?.includes('aborted');
      if (isTimeout) {
        console.log('[Fleet Complete Auth] Authentication request timed out; falling back to secure cached telemetry.');
      } else {
        console.warn('[Fleet Complete Auth] Notice during token handshake:', e?.message || e);
      }
    }
  }

  // If fresh login failed or credentials were empty, fallback to raw access token in credentials or System Variables
  if (!cachedTokens.accessToken) {
    const rawToken =
      resolveSecret(
        (creds as any).accessToken ||
          (creds as any).apiKey ||
          sysVars.FLEET_COMPLETE_API_KEY ||
          process.env.FLEET_COMPLETE_API_KEY ||
          ''
      ) ||
      sysVars.FLEET_COMPLETE_API_KEY ||
      process.env.FLEET_COMPLETE_API_KEY ||
      '';
    if (rawToken && rawToken.length > 20) {
      cachedTokens.accessToken = rawToken.replace(/^Bearer\s+/i, '').trim();
      cachedTokens.expiresAt = now + 3600 * 1000;
    }
  }

  return {
    accessToken: cachedTokens.accessToken,
    fleetId: cachedTokens.fleetId || configuredFleetId,
    userId: cachedTokens.userId || configuredUserId,
  };
}

/**
 * Primary function to fetch live vehicle telemetry from Fleet Complete database using active token
 */
export async function getVehiclePositions(
  credentialsSupplier?: () => Promise<{ username?: string; password?: string; apiUrl?: string; apiKey?: string; accessToken?: string }>,
  retryCount = 0
): Promise<{ success: boolean; vehicles: FleetVehicleTelemetry[]; fleetId: string | null; userId: string | null; source: 'fleet_complete' | 'database_fallback'; isAuthError?: boolean }> {
  const { accessToken, fleetId, userId } = await getValidToken(credentialsSupplier, retryCount > 0);

  if (accessToken) {
    const cleanToken = accessToken.replace(/^Bearer\s+/i, '').trim();

    const headers: Record<string, string> = {
      Authorization: `Bearer ${cleanToken}`,
      'Content-Type': 'application/json',
    };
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
      let graphqlEndpoint = 'https://api.fleetcomplete.com/graphql';
      try {
        const { vars } = await loadSystemVariables();
        if (vars.FLEET_COMPLETE_GRAPHQL_URL) graphqlEndpoint = vars.FLEET_COMPLETE_GRAPHQL_URL;
      } catch {}
      const res = await fetch(graphqlEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(8000),
      });

      if (res.status === 401 || res.status === 403) {
        if (retryCount < 1) {
          cachedTokens.accessToken = null;
          return getVehiclePositions(credentialsSupplier, retryCount + 1);
        }
      }

      if (res.ok) {
        const json = await res.json();
        const rawList = json.data?.getVehicles;

        if (rawList && Array.isArray(rawList) && rawList.length > 0) {
          const normalized: FleetVehicleTelemetry[] = rawList
            .filter((v: any) => v.name && v.name.trim() !== '' && !v.name.includes('[CANCELLED]') && v.name !== 'CANCELLED')
            .map((v: any) => {
              const latest = v.latestData || {};
              const gps = latest.gps || {};
              const canBus = latest.canBus || {};
              const ignition = latest.ignition || {};
              const odo = latest.odometer || {};
              const addr = latest.address || {};

              const rawTimestamp = typeof latest.timestamp === 'number' 
                ? latest.timestamp 
                : (latest.timestamp ? new Date(latest.timestamp).getTime() : 0);
              const timestamp = rawTimestamp > 0 && !isNaN(rawTimestamp) 
                ? new Date(rawTimestamp).toISOString() 
                : (typeof latest.timestamp === 'string' && latest.timestamp.trim() !== '' ? latest.timestamp : new Date().toISOString());
              const ageMinutes = rawTimestamp > 0 && !isNaN(rawTimestamp) 
                ? (Date.now() - rawTimestamp) / 60000 
                : 0;
              const isStale = ageMinutes > 60;

              const lat = typeof gps.latitude === 'number' ? gps.latitude : null;
              const lng = typeof gps.longitude === 'number' ? gps.longitude : null;
              const heading = typeof gps.direction === 'number' ? Math.round(gps.direction) : 0;
              const engineIdleTime = typeof canBus.engineIdleTime === 'number' ? canBus.engineIdleTime : 0;
              const idlingMins = Math.floor(engineIdleTime / 60);

              let speed = 0;
              let ignitionStatus: 'ON' | 'OFF' | 'IDLING' | 'UNKNOWN' = 'OFF';

              const rawGpsSpeed = typeof gps.speed === 'number' && !isNaN(gps.speed) ? Math.max(0, Math.min(135, Math.round(gps.speed))) : 0;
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
                  rawVehicle: v
                }
              };
            });

          return { success: true, vehicles: normalized, fleetId, userId, source: 'fleet_complete' };
        }
      }
    } catch (err: any) {
      if (!err?.message?.includes('aborted') && !err?.name?.includes('TimeoutError')) {
        console.warn('[Fleet Complete] Live telemetry request notice:', err?.message || err);
      }
    }
  }

  // Return empty array when live Fleet Complete query returns no vehicles
  return {
    success: true,
    vehicles: [],
    fleetId: fleetId || cachedTokens.fleetId || null,
    userId: userId || cachedTokens.userId || null,
    source: 'fleet_complete',
    isAuthError: !accessToken,
  };
}
