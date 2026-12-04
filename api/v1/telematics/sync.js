import { fetchLiveFleetCompleteVehicles } from '../../_lib/telematicsHelper.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  try {
    const tenantId =
      req.body?.tenantId ||
      req.query?.tenantId ||
      req.query?.organizationId ||
      req.headers?.['x-tenant-id'] ||
      'rona_atlantic';
    const result = await fetchLiveFleetCompleteVehicles(tenantId, req);

    res.status(200).json({
      success: true,
      fleetCompleteConnected: Boolean(result.fleetCompleteConnected),
      warning: !result.fleetCompleteConnected ? (result.error || result.message || undefined) : undefined,
      message: result.fleetCompleteConnected
        ? 'Fleet telemetry resynced successfully.'
        : (result.error || result.message || 'Sync request processed using database fleet records.'),
      vehiclesCount: (result.vehicles || []).length,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[API /api/v1/telematics/sync] Error:', error);
    res.status(200).json({
      success: false,
      fleetCompleteConnected: false,
      message: error?.message || 'Sync request failed.',
      timestamp: new Date().toISOString(),
    });
  }
}
