import {
  authenticateSecureEnvCaller,
  invalidateSystemVariablesCache,
  syncRuntimeEnvIfNeeded,
} from '../../_lib/secureEnvHelper.js';
import {
  getActiveConnection,
  saveActiveConnection,
  getFleetCompleteToken,
  invalidateTelematicsTokenCache,
} from '../../_lib/telematicsHelper.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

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

    const existingConn = await getActiveConnection(orgId, req);

    const mode = connection_type === 'api_key' ? 'api_key' : 'token';
    const incomingUser = client_id !== undefined ? String(client_id).trim() : '';
    const existingUser = String(existingConn?.client_id || '').trim();
    const userChanged = Boolean(incomingUser && existingUser && incomingUser !== existingUser);

    const userToSave = mode === 'api_key'
      ? ''
      : (client_id !== undefined ? incomingUser : existingUser);
    const secretToSave = mode === 'api_key'
      ? ''
      : ((client_secret && client_secret !== '••••••••••••')
          ? client_secret
          : (userChanged ? '' : (existingConn?.client_secret || '')));
    const apiKeyToSave =
      api_key && api_key !== '••••••••••••' ? api_key : (existingConn?.api_key || '');
    const apiUrlToSave =
      api_url || existingConn?.api_url || 'https://api.fleetcomplete.com/login/token';

    const conn = {
      id: existingConn?.id || 'fc-connection-1',
      provider_name: 'Fleet Complete',
      connection_type: mode,
      api_url: apiUrlToSave,
      api_key: apiKeyToSave,
      client_id: userToSave,
      client_secret: secretToSave,
      access_token: '',
      refresh_token: userChanged ? '' : (existingConn?.refresh_token || ''),
      token_expires_at: null,
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    invalidateSystemVariablesCache();
    invalidateTelematicsTokenCache();

    // Sync updates into Settings -> System Variables (app_env_vars + kv_store_8405be07) first
    const sb = authCtx.dbClient || authCtx.adminClient;
    const nowIso = new Date().toISOString();
    if (mode === 'api_key') {
      for (const deadKey of ['FLEET_COMPLETE_USERNAME', 'FLEET_COMPLETE_PASSWORD']) {
        syncRuntimeEnvIfNeeded(deadKey, '');
        try { await sb.from('app_env_vars').delete().eq('key', deadKey); } catch {}
        try { await sb.from('kv_store_8405be07').delete().eq('key', `system_env_var:${deadKey}`); } catch {}
      }
    }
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
        await sb
          .from('app_env_vars')
          .upsert({ key: k, value: String(v), description: desc, updated_at: nowIso }, { onConflict: 'key' });
      } catch {}
      try {
        await sb.from('kv_store_8405be07').upsert({
          key: `system_env_var:${k}`,
          value: { key: k, value: String(v), description: desc, updated_at: nowIso },
        });
      } catch {}
    }
    invalidateSystemVariablesCache();

    let tokenError = null;
    if (userToSave && secretToSave) {
      try {
        const tokenRes = await getFleetCompleteToken(conn, true, orgId, req);
        if (tokenRes.token) {
          conn.access_token = tokenRes.token;
          conn.token_expires_at = new Date(Date.now() + 3600 * 1000 * 24 * 30).toISOString();
        } else if (tokenRes.error) {
          tokenError = tokenRes.error;
        }
      } catch (e) {
        tokenError = e?.message || null;
      }
    }

    await saveActiveConnection(conn, orgId, req);

    res.status(200).json({
      success: true,
      fleetCompleteConnected: Boolean(conn.access_token),
      message: tokenError
        ? `Credentials saved to System Variables, but live verification reported: ${tokenError}`
        : 'Fleet Complete connection credentials updated and synced to System Variables.',
      connection: {
        provider_name: 'Fleet Complete',
        connection_type: conn.connection_type,
        client_id: conn.client_id,
        has_secret: Boolean(conn.client_secret),
        has_token: Boolean(conn.access_token),
      },
    });
  } catch (error) {
    console.error('[API /api/v1/telematics/update-credentials] Error:', error);
    res.status(500).json({
      success: false,
      error: error?.message || 'Failed to update telematics credentials.',
    });
  }
}
