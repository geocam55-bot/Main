import { fetchLiveFleetCompleteVehicles, getActiveConnection } from './_lib/telematicsHelper.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  try {
    const tenantId = String(
      req.query?.tenantId ||
        req.query?.organizationId ||
        req.headers?.['x-tenant-id'] ||
        'rona_atlantic'
    ).trim();
    const conn = await getActiveConnection(tenantId, req);
    const result = await fetchLiveFleetCompleteVehicles(tenantId, req);

    return res.status(200).json({
      success: true,
      source: result.source || 'fleet_complete',
      fleetCompleteConnected: Boolean(result.fleetCompleteConnected),
      isStale: !result.fleetCompleteConnected,
      fleetId: result.fleetId || conn?.fleet_id || null,
      warning: !result.fleetCompleteConnected ? (result.error || result.message || undefined) : undefined,
      vehicles: result.vehicles || [],
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[API /vehicles] Error:', error);
    res.status(200).json({
      success: false,
      fleetCompleteConnected: false,
      vehicles: [],
      error: error?.message || 'Failed to fetch vehicles',
    });
  }
}
