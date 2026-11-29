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

function createTenantEnvClient(data, error = null) {
  const query = {
    from: vi.fn(() => query),
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(async () => ({ data, error })),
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
    const client = createTenantEnvClient([{ key: 'GEMINI_API_KEY', value: 'tenant-key' }]);

    const result = await requireGeminiClient([client], 'rona_atlantic');

    expect(client.from).toHaveBeenCalledWith('tenant_env_vars');
    expect(client.eq).toHaveBeenCalledWith('organization_id', '34638283-7b3d-47e2-bec8-a9e600e28c4a');
    expect(result.options.apiKey).toBe('tenant-key');
    expect(mocks.GoogleGenAI).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'tenant-key' }));
  });

  it('does not use a Vercel environment key when the tenant row is missing', async () => {
    const client = createTenantEnvClient([]);

    await expect(requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a'))
      .rejects.toThrow('GEMINI_API_KEY is not configured in tenant_env_vars');
    expect(client.from).toHaveBeenCalledTimes(1);
    expect(mocks.GoogleGenAI).not.toHaveBeenCalled();
  });

  it('surfaces tenant_env_vars lookup errors', async () => {
    const client = createTenantEnvClient(null, { message: 'permission denied' });

    await expect(requireGeminiClient([client], '34638283-7b3d-47e2-bec8-a9e600e28c4a'))
      .rejects.toThrow('Unable to load GEMINI_API_KEY from tenant_env_vars: permission denied');
    expect(mocks.GoogleGenAI).not.toHaveBeenCalled();
  });
});
