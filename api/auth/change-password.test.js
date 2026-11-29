import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  applySecureEnvCorsAndMethodGuard: vi.fn(() => true),
  authenticateSecureEnvCaller: vi.fn(),
  parseJsonBody: vi.fn((req) => req.body),
  getSupabaseEnv: vi.fn(),
  createClient: vi.fn(),
  signInWithPassword: vi.fn(),
  updateUser: vi.fn(),
  updateProfile: vi.fn(),
  profileById: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

vi.mock('../_lib/secureEnvHelper.js', () => ({
  applySecureEnvCorsAndMethodGuard: mocks.applySecureEnvCorsAndMethodGuard,
  authenticateSecureEnvCaller: mocks.authenticateSecureEnvCaller,
  parseJsonBody: mocks.parseJsonBody,
  getSupabaseEnv: mocks.getSupabaseEnv,
}));

import handler from './change-password.js';

function createResponse() {
  const res = {
    statusCode: 200,
    body: null,
    setHeader: vi.fn(),
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  return res;
}

describe('change-password API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateSecureEnvCaller.mockResolvedValue({
      error: null,
      userId: 'authenticated-user-id',
      userEmail: 'person@example.com',
    });
    mocks.signInWithPassword.mockResolvedValue({
      data: { user: { id: 'authenticated-user-id', user_metadata: { display_name: 'User' } } },
      error: null,
    });
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.profileById.mockResolvedValue({ data: { id: 'authenticated-user-id' }, error: null });
    mocks.updateProfile.mockReturnValue({
      eq: vi.fn(() => ({
        select: vi.fn(() => ({
          maybeSingle: mocks.profileById,
        })),
      })),
    });

    mocks.getSupabaseEnv.mockReturnValue({
      supabaseUrl: 'https://example.supabase.co',
      publicAnonKey: 'anon-key',
    });
    mocks.createClient.mockReturnValue({
      auth: {
        signInWithPassword: mocks.signInWithPassword,
        updateUser: mocks.updateUser,
      },
      from: vi.fn(() => ({ update: mocks.updateProfile })),
    });
  });

  it('verifies the current password and updates only the authenticated user', async () => {
    const req = {
      method: 'POST',
      headers: {},
      body: { currentPassword: 'CurrentPass1!', newPassword: 'NewStrongPass1!' },
    };
    const res = createResponse();

    await handler(req, res);

    expect(mocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'person@example.com',
      password: 'CurrentPass1!',
    });
    expect(mocks.updateUser).toHaveBeenCalledWith(expect.objectContaining({
      password: 'NewStrongPass1!',
      data: { display_name: 'User', needs_password_change: false },
    }));
    expect(mocks.updateProfile).toHaveBeenCalledWith(expect.objectContaining({
      needs_password_change: false,
      temp_password: null,
      temp_password_created_at: null,
    }));
    expect(res.body).toEqual({ success: true, profileUpdated: true, warning: undefined });
  });

  it('rejects weak passwords before reauthenticating', async () => {
    const req = {
      method: 'POST',
      headers: {},
      body: { currentPassword: 'CurrentPass1!', newPassword: 'weak' },
    };
    const res = createResponse();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('rejects a caller whose current password does not match their signed-in identity', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { user: { id: 'different-user-id' } },
      error: null,
    });
    const req = {
      method: 'POST',
      headers: {},
      body: { currentPassword: 'CurrentPass1!', newPassword: 'NewStrongPass1!' },
    };
    const res = createResponse();

    await handler(req, res);

    expect(res.statusCode).toBe(401);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('requires an authenticated caller', async () => {
    mocks.authenticateSecureEnvCaller.mockResolvedValue({
      error: 'Unauthorized',
      status: 401,
    });
    const req = {
      method: 'POST',
      headers: {},
      body: { currentPassword: 'CurrentPass1!', newPassword: 'NewStrongPass1!' },
    };
    const res = createResponse();

    await handler(req, res);

    expect(res.statusCode).toBe(401);
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });
});
