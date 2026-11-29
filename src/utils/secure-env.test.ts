import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  getServerHeaders: vi.fn(),
}));

vi.mock('./supabase/client', () => ({
  createClient: () => ({ from: mocks.from }),
}));

vi.mock('./server-headers', () => ({
  getServerHeaders: mocks.getServerHeaders,
}));

import { getLastSecureEnvError, listAppEnv } from './secure-env';

function emptyAppEnvQuery() {
  return {
    select: () => ({
      order: async () => ({ data: [], error: null }),
    }),
  };
}

describe('listAppEnv', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getServerHeaders.mockResolvedValue({});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, vars: [] }),
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('falls back to the browser Supabase project when the server list is empty', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'app_env_vars') {
        return {
          select: () => ({
            order: async () => ({
              data: [{ key: 'LIVE_API_KEY', value: 'secret' }],
              error: null,
            }),
          }),
        };
      }
      if (table === 'kv_store_8405be07') {
        return {
          select: () => ({
            like: async () => ({ data: [], error: null }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    await expect(listAppEnv()).resolves.toEqual([
      { key: 'LIVE_API_KEY', value: 'secret' },
    ]);
  });

  it('loads legacy system_settings rows when app_env_vars is empty', async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === 'app_env_vars') return emptyAppEnvQuery();
      if (table === 'system_settings') {
        return {
          select: async () => ({
            data: [{
              setting_key: 'LEGACY_API_KEY',
              setting_value: 'secret',
              updated_at: '2026-11-29T00:00:00Z',
            }],
            error: null,
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    await expect(listAppEnv()).resolves.toEqual([
      {
        key: 'LEGACY_API_KEY',
        value: 'secret',
        updated_at: '2026-11-29T00:00:00Z',
      },
    ]);
  });

  it('preserves server access errors instead of showing an empty list as success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        success: false,
        error: 'System variables are unavailable because the LIVE deployment is missing SUPABASE_SERVICE_ROLE_KEY.',
      }),
    }));
    mocks.from.mockImplementation((table: string) => {
      if (table === 'app_env_vars') {
        return {
          select: () => ({
            order: async () => ({ data: null, error: { message: 'permission denied' } }),
          }),
        };
      }
      if (table === 'system_settings') {
        return {
          select: async () => ({ data: null, error: { message: 'permission denied' } }),
        };
      }
      if (table === 'kv_store_8405be07') {
        return {
          select: () => ({
            like: async () => ({ data: null, error: { message: 'permission denied' } }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    await expect(listAppEnv()).resolves.toEqual([]);
    expect(getLastSecureEnvError()).toContain('SUPABASE_SERVICE_ROLE_KEY');
  });
});
