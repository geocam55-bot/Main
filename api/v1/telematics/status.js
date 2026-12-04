import { getActiveConnection, getFleetCompleteToken } from '../../_lib/telematicsHelper.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  try {
    const tenantId =
      String(
        req.query?.tenantId ||
          req.query?.organizationId ||
          req.headers?.['x-tenant-id'] ||
          ''
      ).trim() || null;
    const conn = await getActiveConnection(tenantId, req);
    const { token, fleetId, error: tokenErr } = await getFleetCompleteToken(
      conn,
      false,
      tenantId,
      req
    );

    const hasCredentials = Boolean(
      (conn.client_id && conn.client_secret) ||
        (conn.api_key && (conn.api_key.split('.').length === 3 || conn.api_key.length > 40)) ||
        token
    );
    const isConnected = Boolean(token);

    res.status(200).json({
      configured: hasCredentials,
      status: isConnected ? 'connected' : hasCredentials ? 'failed' : 'unconfigured',
      healthStatus: isConnected ? 'connected' : 'failed',
      activeConfigMode: conn.connection_type === 'api_key' ? 'API Key' : 'Token',
      cachedFleetId: fleetId || conn.fleet_id || '',
      connectionType: conn.connection_type || 'token',
      apiUrl: conn.api_url || '',
      tokenCached: isConnected,
      tokenExpiresInMin:
        isConnected && conn.token_expires_at
          ? Math.max(0, Math.round((new Date(conn.token_expires_at).getTime() - Date.now()) / 60000))
          : isConnected
            ? 30
            : 0,
      tokenExpiresAt: conn.token_expires_at || null,
      lastSuccessfulConnection: conn.last_successful_connection || conn.updated_at || null,
      lastSuccessfulApiRequest: conn.last_successful_api_request || null,
      lastTokenRefresh: conn.last_token_refresh || conn.updated_at || null,
      clientId: conn.client_id || '',
      hasSecret: Boolean(conn.client_secret),
      hasApiKey: Boolean(conn.api_key),
      accessToken: token ? `${token.substring(0, 12)}...` : '',
      lastError: isConnected ? null : (tokenErr || conn.last_error || null),
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[API /api/v1/telematics/status] Error:', error);
    res.status(200).json({
      configured: false,
      status: 'disconnected',
      healthStatus: 'failed',
      cachedFleetId: '',
      clientId: '',
      hasSecret: false,
      error: error?.message || 'Status check failed',
      timestamp: new Date().toISOString(),
    });
  }
}
