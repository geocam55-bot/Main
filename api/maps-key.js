import { loadSystemVariables } from './_lib/secureEnvHelper.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  const organizationId = String(
    req.query?.tenantId ||
      req.query?.organizationId ||
      req.headers?.['x-tenant-id'] ||
      req.headers?.['x-organization-id'] ||
      ''
  ).trim();

  try {
    const { vars, systemVars, tenantVars } = await loadSystemVariables({
      organizationId: organizationId || null,
      req,
    });

    const pick = (keys) => {
      for (const k of keys) {
        if (tenantVars[k]) return { value: tenantVars[k], source: `tenant_env_vars:${k}` };
      }
      for (const k of keys) {
        if (systemVars[k]) return { value: systemVars[k], source: `app_env_vars:${k}` };
      }
      for (const k of keys) {
        const envVal = String(process.env[k] || '').trim();
        if (envVal) return { value: envVal, source: `process_env:${k}` };
      }
      return { value: '', source: 'none' };
    };

    const mapsKey = pick([
      'GOOGLE_MAPS_PLATFORM_KEY',
      'VITE_GOOGLE_MAPS_PLATFORM_KEY',
      'GOOGLE_MAPS_API_KEY',
      'VITE_GOOGLE_MAPS_API_KEY',
      'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY',
      'REACT_APP_GOOGLE_MAPS_API_KEY',
      'GOOGLE_MAP_KEY',
      'MAPS_API_KEY',
    ]);

    const mapId = pick(['GOOGLE_MAPS_MAP_ID', 'VITE_GOOGLE_MAPS_MAP_ID', 'MAPS_MAP_ID']);
    const tomtomKey = pick(['TOMTOM_API_KEY', 'FLEET_TOMTOM_API_KEY', 'VITE_TOMTOM_API_KEY']);

    return res.status(200).json({
      success: Boolean(mapsKey.value || tomtomKey.value),
      apiKey: mapsKey.value,
      key: mapsKey.value,
      mapId: mapId.value,
      tomtomKey: tomtomKey.value,
      source: mapsKey.source,
    });
  } catch (err) {
    const fallbackKey = String(
      process.env.GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.VITE_GOOGLE_MAPS_PLATFORM_KEY ||
        process.env.GOOGLE_MAPS_API_KEY ||
        ''
    ).trim();
    const fallbackMapId = String(
      process.env.GOOGLE_MAPS_MAP_ID || process.env.VITE_GOOGLE_MAPS_MAP_ID || ''
    ).trim();
    const fallbackTomTom = String(
      process.env.TOMTOM_API_KEY || process.env.FLEET_TOMTOM_API_KEY || ''
    ).trim();

    return res.status(200).json({
      success: Boolean(fallbackKey || fallbackTomTom),
      apiKey: fallbackKey,
      key: fallbackKey,
      mapId: fallbackMapId,
      tomtomKey: fallbackTomTom,
      source: fallbackKey ? 'process_env' : 'none',
      warning: err?.message,
    });
  }
}
