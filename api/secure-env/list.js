import {
  applySecureEnvCorsAndMethodGuard,
  authenticateSecureEnvCaller,
  authorizeScopeAccess,
  isMissingTableError,
  loadSystemVariables,
  syncRuntimeEnvIfNeeded,
  tryAutoProvisionTables,
} from '../_lib/secureEnvHelper.js';

export default async function handler(req, res) {
  if (!applySecureEnvCorsAndMethodGuard(req, res, ['GET', 'OPTIONS'])) return;

  try {
    const authCtx = await authenticateSecureEnvCaller(req);
    if (authCtx.error) {
      return res.status(authCtx.status || 401).json({ success: false, error: authCtx.error, vars: [] });
    }

    const rawScope = req.query?.scope ? String(req.query.scope).trim().toLowerCase() : 'system';
    const scope = rawScope === 'tenant' ? 'tenant' : rawScope === 'system' ? 'system' : null;
    if (!scope) {
      return res.status(400).json({ success: false, error: 'Invalid scope.', vars: [] });
    }

    const requestedOrgId = req.query?.organizationId ? String(req.query.organizationId) : '';
    const access = authorizeScopeAccess(authCtx, scope, requestedOrgId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, error: access.error, vars: [] });
    }

    if (scope === 'system' && authCtx.isAppSession && authCtx.hasServiceRole === false && !authCtx.hasValidUserJwt) {
      return res.status(503).json({
        success: false,
        error: 'System variables are unavailable because the LIVE deployment is missing SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY). Configure it in the deployment environment and redeploy.',
        vars: [],
      });
    }

    const { dbClient, adminClient } = authCtx;
    const client = dbClient || adminClient;

    if (scope === 'tenant') {
      const orgId = access.organizationId;
      let { data, error } = await client
        .from('tenant_env_vars')
        .select('*')
        .eq('organization_id', orgId)
        .order('key');

      if (error && isMissingTableError(error)) {
        const provisioned = await tryAutoProvisionTables(adminClient);
        if (provisioned) {
          ({ data, error } = await client
            .from('tenant_env_vars')
            .select('*')
            .eq('organization_id', orgId)
            .order('key'));
        }
      }

      if (error && isMissingTableError(error)) {
        const { data: settingsData, error: settingsErr } = await client
          .from('tenant_settings')
          .select('organization_id, setting_key, setting_value, updated_at')
          .eq('organization_id', orgId);
        if (!settingsErr) {
          const mapped = (settingsData || [])
            .filter((row) => row?.setting_key)
            .map((row) => ({
              organization_id: row.organization_id,
              key: row.setting_key,
              value: row.setting_value || '',
              description: null,
              updated_at: row.updated_at || null,
            }))
            .sort((a, b) => a.key.localeCompare(b.key));
          return res.status(200).json({ success: true, vars: mapped, source: 'tenant_settings' });
        }
      }

      if (error) {
        return res.status(500).json({ success: false, error: error.message, vars: [] });
      }
      return res.status(200).json({ success: true, vars: data || [] });
    }

    let { data, error } = await client.from('app_env_vars').select('*').order('key');

    if (error && isMissingTableError(error)) {
      const provisioned = await tryAutoProvisionTables(adminClient);
      if (provisioned) {
        ({ data, error } = await client.from('app_env_vars').select('*').order('key'));
      }
    }

    const hasVisibleAppVars = Array.isArray(data)
      && data.some((row) => !String(row?.key || '').startsWith('__'));
    if ((error && isMissingTableError(error)) || (!error && !hasVisibleAppVars)) {
      const { data: sysData, error: sysErr } = await client
        .from('system_settings')
        .select('setting_key, setting_value, updated_at');
      if (!sysErr) {
        const mapped = (sysData || [])
          .filter((row) => row?.setting_key && !String(row.setting_key).startsWith('__'))
          .map((row) => ({
            key: row.setting_key,
            value: row.setting_value || '',
            description: null,
            updated_at: row.updated_at || null,
          }))
          .sort((a, b) => a.key.localeCompare(b.key));
        if (mapped.length > 0) {
          return res.status(200).json({ success: true, vars: mapped, source: 'system_settings' });
        }
      }
    }

    if (error || !data || data.length === 0) {
      try {
        const { data: kvData } = await client
          .from('kv_store_8405be07')
          .select('key, value')
          .like('key', 'system_env_var:%');
        if (Array.isArray(kvData) && kvData.length > 0) {
          const mappedKv = kvData
            .map((row) => row?.value)
            .filter((v) => v && typeof v === 'object' && v.key && !String(v.key).startsWith('__'))
            .sort((a, b) => String(a.key).localeCompare(String(b.key)));
          if (mappedKv.length > 0) {
            return res.status(200).json({ success: true, vars: mappedKv, source: 'kv_store_8405be07' });
          }
        }
      } catch {}
    }

    if (error) {
      return res.status(500).json({ success: false, error: error.message, vars: [] });
    }
    const byKey = new Map();
    const tsMs = (v) => {
      const ms = v?.updated_at ? Date.parse(String(v.updated_at)) : 0;
      return Number.isFinite(ms) ? ms : 0;
    };
    const putVar = (row) => {
      if (!row || !row.key || String(row.key).startsWith('__')) return;
      const prev = byKey.get(row.key);
      if (!prev || tsMs(row) >= tsMs(prev)) {
        byKey.set(row.key, row);
      }
    };

    const appKeys = new Set();
    for (const row of data || []) {
      if (row?.key) appKeys.add(String(row.key).trim().toUpperCase());
      putVar(row);
    }

    const kvByKey = new Map();
    try {
      const { data: kvData } = await client
        .from('kv_store_8405be07')
        .select('key, value')
        .like('key', 'system_env_var:%');
      if (Array.isArray(kvData) && kvData.length > 0) {
        for (const row of kvData) {
          const v = row?.value;
          if (v && typeof v === 'object' && v.key) {
            const normKey = String(v.key).trim().toUpperCase();
            kvByKey.set(v.key, v);
            if (!hasVisibleAppVars) {
              putVar(v);
            } else if (!normKey.startsWith('__') && !appKeys.has(normKey)) {
              Promise.resolve(
                client.from('kv_store_8405be07').delete().eq('key', row.key)
              ).catch(() => {});
            } else if (appKeys.has(normKey)) {
              putVar(v);
            }
          }
        }
      }
    } catch {}

    if (Array.isArray(data) && data.length > 0) {
      for (const row of data) {
        if (!row || !row.key || String(row.key).startsWith('__')) continue;
        const kvRow = kvByKey.get(row.key);
        if (!kvRow || tsMs(row) > tsMs(kvRow) || String(kvRow.value ?? '') !== String(row.value ?? '')) {
          if (tsMs(row) >= tsMs(kvRow)) {
            if (typeof syncRuntimeEnvIfNeeded === 'function') {
              syncRuntimeEnvIfNeeded(row.key, row.value);
            }
            Promise.resolve(
              client.from('kv_store_8405be07').upsert({
                key: `system_env_var:${row.key}`,
                value: {
                  key: row.key,
                  value: row.value,
                  description: row.description || null,
                  updated_at: row.updated_at || new Date().toISOString(),
                },
              })
            ).catch(() => {});
          }
        }
      }
    }

    const visibleVars = Array.from(byKey.values()).sort((a, b) =>
      String(a.key).localeCompare(String(b.key))
    );
    if (typeof loadSystemVariables === 'function') {
      Promise.resolve(loadSystemVariables({ req, forceRefresh: true })).catch(() => {});
    }
    return res.status(200).json({ success: true, vars: visibleVars });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'Server error while listing environment variables.',
      vars: [],
    });
  }
}
