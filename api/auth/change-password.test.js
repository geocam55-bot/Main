import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  applySecureEnvCorsAndMethodGuard: vi.fn(() => true),
  authenticateSecureEnvCaller: vi.fn(),
  parseJsonBody: vi.fn((req) => req.body),
  getSupabaseEnv: vi.fn(),
  getUserById: vi.fn(),
  updateUserById: vi.fn(),
  updateProfile: vi.fn(),
  profileById: vi.fn(),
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
    });
    mocks.getUserById.mockResolvedValue({
      data: { user: { user_metadata: { display_name: 'User' } } },
      error: null,
    });
    mocks.updateUserById.mockResolvedValue({ error: null });
    mocks.profileById.mockResolvedValue({ data: { id: 'authenticated-user-id' }, error: null });
    mocks.updateProfile.mockReturnValue({
      eq: vi.fn(() => ({
        select: vi.fn(() => ({
          maybeSingle: mocks.profileById,
        })),
      })),
    });

    mocks.getSupabaseEnv.mockReturnValue({
      hasServiceRole: true,
      adminClient: {
        auth: {
          admin: {
            getUserById: mocks.getUserById,
            updateUserById: mocks.updateUserById,
          },
        },
        from: vi.fn(() => ({ update: mocks.updateProfile })),
      },
    });
  });

  it('updates only the authenticated user and clears temporary-password status', async () => {
    const req = { method: 'POST', headers: {}, body: { newPassword: 'NewStrongPass1!' } };
    const res = createResponse();

    await handler(req, res);

    expect(mocks.getUserById).toHaveBeenCalledWith('authenticated-user-id');
    expect(mocks.updateUserById).toHaveBeenCalledWith('authenticated-user-id', expect.objectContaining({
      password: 'NewStrongPass1!',
      user_metadata: { display_name: 'User', needs_password_change: false },
    }));
    expect(mocks.updateProfile).toHaveBeenCalledWith(expect.objectContaining({
      needs_password_change: false,
      temp_password: null,
      temp_password_created_at: null,
    }));
    expect(res.body).toEqual({ success: true, profileUpdated: true, warning: undefined });
  });

  it('rejects weak passwords before calling the Auth admin API', async () => {
    const req = { method: 'POST', headers: {}, body: { newPassword: 'weak' } };
    const res = createResponse();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(mocks.getUserById).not.toHaveBeenCalled();
    expect(mocks.updateUserById).not.toHaveBeenCalled();
  });

  it('requires an authenticated caller', async () => {
    mocks.authenticateSecureEnvCaller.mockResolvedValue({
      error: 'Unauthorized',
      status: 401,
    });
    const req = { method: 'POST', headers: {}, body: { newPassword: 'NewStrongPass1!' } };
    const res = createResponse();

    await handler(req, res);

    expect(res.statusCode).toBe(401);
    expect(mocks.getUserById).not.toHaveBeenCalled();
  });
});
