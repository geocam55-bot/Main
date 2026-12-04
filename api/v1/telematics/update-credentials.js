import {
  authenticateSecureEnvCaller,
  invalidateSystemVariablesCache,
  syncRuntimeEnvIfNeeded,
} from '../../_lib/secureEnvHelper.js';
import { getActiveConnection, saveActiveConnection, getFleetCompleteToken } from '../../_lib/telematicsHelper.js';

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const authCtx = await authenticateSecureEnvCaller(req);
    if (authCtx.error || !authCtx.isAdmin) {
      return res.status(authCtx.status || (authCtx.error ? 401 : 403)).json({
        success: false,
        error: authCtx.error || 'Forbidden: Admin privileges are required to update telematics credentials.',
      });
    }

    const { client_id, client_secret, api_key, api_url, connection_type, organizationId } = req.body || {};
    const orgId = organizationId || authCtx.organizationId || null;

    const existingConn = await getActiveConnection(orgId);

    const userToSave = client_id !== undefined ? client_id : (existingConn?.client_id || '');
    const secretToSave = (client_secret && client_secret !== '••••••••••••')
      ? client_secret
      : (existingConn?.client_secret || '');
    const apiKeyToSave = (api_key && api_key !== '••••••••••••')
      ? api_key
      : (existingConn?.api_key || '');
    const apiUrlToSave = api_url || existingConn?.api_url || 'https://api.fleetcomplete.com/login/token';

    const conn = {
      id: existingConn?.id || "fc-connection-1",
      provider_name: 'Fleet Complete',
      connection_type: connection_type || existingConn?.connection_type || 'token',
      api_url: apiUrlToSave,
      api_key: apiKeyToSave,
      client_id: userToSave,
      client_secret: secretToSave,
      access_token: existingConn?.access_token || '',
      refresh_token: existingConn?.refresh_token || '',
      token_expires_at: existingConn?.token_expires_at || null,
      is_active: true,
      updated_at: new Date().toISOString()
    };

    if (userToSave && secretToSave) {
      try {
        const tokenRes = await getFleetCompleteToken(conn, true, orgId);
        if (tokenRes.token) {
          conn.access_token = tokenRes.token;
          conn.token_expires_at = new Date(Date.now() + 3600 * 1000 * 24 * 30).toISOString();
        }
      } catch (e) {
        console.warn("[Fleet Complete Test Auth Notice]", e);
      }
    }

    await saveActiveConnection(conn, orgId);

    // Sync updates into Settings -> System Variables (app_env_vars + kv_store_8405be07)
    const sb = authCtx.dbClient || authCtx.adminClient;
    const nowIso = new Date().toISOString();
    const syncPairs = [
      ['FLEET_COMPLETE_USERNAME', userToSave, 'Fleet Complete login username'],
      ['FLEET_COMPLETE_PASSWORD', secretToSave, 'Fleet Complete login password'],
      ['FLEET_COMPLETE_API_KEY', apiKeyToSave, 'Fleet Complete API key / token'],
      ['FLEET_COMPLETE_URL', apiUrlToSave, 'Fleet Complete token or organization URL'],
    ];
    for (const [k, v, desc] of syncPairs) {
      if (!v) continue;
      syncRuntimeEnvIfNeeded(k, v);
      try {
        await sb.from('app_env_vars').upsert(
          { key: k, value: String(v), description: desc, updated_at: nowIso },
          { onConflict: 'key' }
        );
      } catch {}
      try {
        await sb.from('kv_store_8405be07').upsert({
          key: `system_env_var:${k}`,
          value: { key: k, value: String(v), description: desc, updated_at: nowIso },
        });
      } catch {}
    }
    invalidateSystemVariablesCache();

    res.status(200).json({
      success: true,
      message: "Fleet Complete connection credentials updated and synced to System Variables.",
      connection: {
        provider_name: "Fleet Complete",
        connection_type: conn.connection_type,
        client_id: conn.client_id,
        has_secret: !!conn.client_secret,
        has_token: !!conn.access_token
      }
    });
  } catch (error) {
    console.error("[API /api/v1/telematics/update-credentials] Error:", error);
    res.status(500).json({
      success: false,
      error: error?.message || "Failed to update telematics credentials.",
    });
  }
}
