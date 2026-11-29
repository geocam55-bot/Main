import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  GoogleGenAI: vi.fn().mockImplementation((options) => ({ options })),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: mocks.GoogleGenAI,
  Type: {},
  ThinkingLevel: {},
}));

import { requireGeminiClient } from './aiHelper.js';

function createSupabaseEnvClient(dataByTable) {
  let table;
  const filters = {};
  const query = {
    from: vi.fn((name) => {
      table = name;
      Object.keys(filters).forEach((key) => delete filters[key]);
      return query;
    }),
    select: vi.fn(() => query),
    eq: vi.fn((key, value) => {
      filters[key] = value;
      return query;
    }),
    in: vi.fn(async (key, values) => {
      const result = dataByTable[table] || { data: [], error: null };
      if (result.error) return result;
      return {
        ...result,
        data: (result.data || []).filter((row) => {
          if (filters.organization_id && row.organization_id !== filters.organization_id) return false;
          if (Array.isArray(values) && !values.includes(row[key])) return false;
          return true;
        }),
      };
    }),
    like: vi.fn(async (key, pattern) => {
      const result = dataByTable[table] || { data: [], error: null };
      if (result.error) return result;
      const prefix = String(pattern || '').replace(/%$/, '');
      return {
        ...result,
        data: (result.data || []).filter((row) => String(row?.[key] || '').startsWith(prefix)),
      };
    }),
  };
  return query;
}

describe('requireGeminiClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = 'vercel-deployment-key';
  });

  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
  });

  it('loads the organization key from tenant_env_vars using the normalized organization ID', async () => {
    const client = createSupabaseEnvClient({
      tenant_env_vars: {
        data: [{
          organization_id: '34638283-7b3d-47e2-bec8-a9e600e28c4a',
          key: 'GEMINI_API_KEY',
          value: 'tenant-key',
        }],
        error: null,
      },
      app_env_vars: { data: [{ key: 'GEMINI_API_KEY', value: 'global-key' }], error: null },
    });

    const result = await requireGeminiClient([client], 'rona_atlantic');

    expect(client.from).toHaveBeenCalledWith('tenant_env_vars');
    expect(client.in).toHaveBeenCalledWith('organization_id', expect.arrayContaining([
      '34638283-7b3d-47e2-bec8-a9e600e28c4a',
      'rona_atlantic',
    ]));
    expect(result.options.apiKey).toBe('tenant-key');
    expect(mocks.GoogleGenAI).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'tenant-key' }));
  });

  it('finds legacy tenant rows stored under an organization alias', async () => {
    const client = createSupabaseEnvClient({
      tenant_env_vars: {
        data: [{ organization_id: 'rona_atlantic', key: 'GEMINI_API_KEY', value: 'legacy-tenant-key' }],
        error: null,
      },
    });

    const result = await requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a');

    expect(result.options.apiKey).toBe('legacy-tenant-key');
    expect(client.in).toHaveBeenCalledWith('organization_id', expect.arrayContaining(['rona_atlantic']));
  });

  it('reads legacy tenant_settings rows', async () => {
    const client = createSupabaseEnvClient({
      tenant_settings: {
        data: [{
          organization_id: '34638283-7b3d-47e2-bec8-a9e600e28c4a',
          setting_key: 'GEMINI_API_KEY',
          setting_value: 'legacy-tenant-settings-key',
        }],
        error: null,
      },
    });

    const result = await requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a');

    expect(result.options.apiKey).toBe('legacy-tenant-settings-key');
  });

  it('loads a legacy system_settings key when other Supabase tables have no key', async () => {
    const client = createSupabaseEnvClient({
      tenant_env_vars: { data: [], error: null },
      app_env_vars: { data: [], error: null },
      system_settings: {
        data: [{ setting_key: 'GEMINI_API_KEY', setting_value: 'legacy-system-key' }],
        error: null,
      },
    });

    const result = await requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a');

    expect(result.options.apiKey).toBe('legacy-system-key');
  });

  it('loads a legacy system variable from kv_store', async () => {
    const client = createSupabaseEnvClient({
      tenant_env_vars: { data: [], error: null },
      tenant_settings: {
        data: null,
        error: { code: 'PGRST205', message: "Could not find the table 'public.tenant_settings' in the schema cache" },
      },
      app_env_vars: { data: [], error: null },
      system_settings: {
        data: null,
        error: { code: 'PGRST205', message: "Could not find the table 'public.system_settings' in the schema cache" },
      },
      kv_store_8405be07: {
        data: [{
          key: 'system_env_var:GEMINI_API_KEY',
          value: { key: 'GEMINI_API_KEY', value: 'legacy-kv-key' },
        }],
        error: null,
      },
    });

    const result = await requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a');

    expect(result.options.apiKey).toBe('legacy-kv-key');
  });

  it('loads a Supabase system variable when no tenant key is present', async () => {
    const client = createSupabaseEnvClient({
      tenant_env_vars: { data: [], error: null },
      app_env_vars: { data: [{ key: 'GEMINI_API_KEY', value: 'system-db-key' }], error: null },
    });

    const result = await requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a');

    expect(client.from).toHaveBeenCalledWith('tenant_env_vars');
    expect(client.from).toHaveBeenCalledWith('app_env_vars');
    expect(result.options.apiKey).toBe('system-db-key');
  });

  it('does not use a Vercel environment key when no database key exists', async () => {
    const client = createSupabaseEnvClient({
      tenant_env_vars: { data: [], error: null },
      tenant_settings: {
        data: null,
        error: { code: 'PGRST205', message: "Could not find the table 'public.tenant_settings' in the schema cache" },
      },
      app_env_vars: { data: [], error: null },
      system_settings: {
        data: null,
        error: { code: 'PGRST205', message: "Could not find the table 'public.system_settings' in the schema cache" },
      },
      kv_store_8405be07: {
        data: null,
        error: { code: 'PGRST205', message: "Could not find the table 'public.kv_store_8405be07' in the schema cache" },
      },
    });

    await expect(requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a'))
      .rejects.toThrow('GEMINI_API_KEY is not configured in Supabase');
    expect(client.from).toHaveBeenCalledTimes(5);
    expect(mocks.GoogleGenAI).not.toHaveBeenCalled();
  });

  it('surfaces tenant_env_vars lookup errors', async () => {
    const client = createSupabaseEnvClient({
      tenant_env_vars: { data: null, error: { message: 'permission denied' } },
      app_env_vars: { data: [], error: null },
      system_settings: { data: [], error: null },
    });

    await expect(requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a'))
      .rejects.toThrow('Unable to load GEMINI_API_KEY from Supabase environment tables: tenant_env_vars: permission denied');
    expect(mocks.GoogleGenAI).not.toHaveBeenCalled();
  });
});
