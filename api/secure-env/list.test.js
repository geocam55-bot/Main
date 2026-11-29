import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: { from: vi.fn() },
}));

vi.mock('../_lib/secureEnvHelper.js', () => ({
  applySecureEnvCorsAndMethodGuard: vi.fn(() => true),
  authenticateSecureEnvCaller: vi.fn(async () => ({
    dbClient: mocks.db,
    adminClient: mocks.db,
    error: null,
  })),
  authorizeScopeAccess: vi.fn(() => ({ allowed: true, organizationId: null })),
  isMissingTableError: vi.fn(() => false),
  tryAutoProvisionTables: vi.fn(async () => false),
}));

import handler from './list.js';

describe('secure-env list API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('falls back to system_settings when app_env_vars exists but is empty', async () => {
    mocks.db.from.mockImplementation((table) => {
      if (table === 'app_env_vars') {
        return {
          select: () => ({
            order: async () => ({ data: [], error: null }),
          }),
        };
      }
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

    const res = {
      body: null,
      setHeader: vi.fn(),
      status: vi.fn(function () {
        return res;
      }),
      json: vi.fn(function (body) {
        res.body = body;
        return res;
      }),
    };

    await handler({ method: 'GET', query: { scope: 'system' }, headers: {} }, res);

    expect(res.body).toEqual({
      success: true,
      vars: [{
        key: 'LEGACY_API_KEY',
        value: 'secret',
        description: null,
        updated_at: '2026-11-29T00:00:00Z',
      }],
      source: 'system_settings',
    });
  });
});
