import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  getUser: vi.fn(),
  generateLink: vi.fn(),
  verifyOtp: vi.fn(),
  usersRows: [],
  profilesRows: [],
  tenantRow: null,
  kvRow: null,
  upserts: [],
  deletes: [],
  isAdminToken: false,
}));

function buildQueryBuilder(table) {
  const filters = {};
  let limitVal = null;
  let mode = 'select';

  const execute = async () => {
    if (mode === 'delete') {
      mocks.deletes.push({ table, filters: { ...filters } });
      return { data: null, error: null };
    }
    if (table === 'users') {
      let rows = [...mocks.usersRows];
      if (filters.ilikeEmail) {
        const needle = String(filters.ilikeEmail).trim().toLowerCase();
        rows = rows.filter((r) => String(r.email || '').trim().toLowerCase() === needle);
      }
      if (limitVal) rows = rows.slice(0, limitVal);
      return { data: rows, error: null };
    }
    if (table === 'profiles') {
      let rows = [...mocks.profilesRows];
      if (filters.eqId) rows = rows.filter((r) => r.id === filters.eqId);
      if (filters.ilikeEmail) {
        const needle = String(filters.ilikeEmail).trim().toLowerCase();
        rows = rows.filter((r) => String(r.email || '').trim().toLowerCase() === needle);
      }
      if (limitVal) rows = rows.slice(0, limitVal);
      return { data: rows, error: null };
    }
    if (table === 'tenants') {
      return { data: mocks.tenantRow ? [mocks.tenantRow] : [], error: null };
    }
    if (table === 'kv_store_8405be07') {
      return { data: mocks.kvRow ? [mocks.kvRow] : [], error: null };
    }
    if (table === 'trucks') {
      return { data: [], error: null };
    }
    return { data: [], error: null };
  };

  const builder = {
    select: vi.fn(() => builder),
    ilike: vi.fn((col, val) => {
      if (col === 'email') filters.ilikeEmail = val;
      return builder;
    }),
    eq: vi.fn((col, val) => {
      if (col === 'id') filters.eqId = val;
      if (col === 'tenantId') filters.tenantId = val;
      if (col === 'key') filters.key = val;
      if (col === 'assignedTruckId') filters.assignedTruckId = val;
      return builder;
    }),
    limit: vi.fn((n) => {
      limitVal = n;
      return builder;
    }),
    maybeSingle: vi.fn(async () => {
      const res = await execute();
      return { data: res.data?.[0] || null, error: res.error };
    }),
    upsert: vi.fn(async (payload) => {
      mocks.upserts.push({ table, payload });
      return { data: null, error: null };
    }),
    delete: vi.fn(() => {
      mode = 'delete';
      return builder;
    }),
    then: (resolve, reject) => execute().then(resolve, reject),
  };

  return builder;
}

const mockSupabaseClient = {
  auth: {
    signInWithPassword: mocks.signInWithPassword,
    getUser: mocks.getUser,
    admin: {
      generateLink: mocks.generateLink,
    },
    verifyOtp: mocks.verifyOtp,
  },
  from: vi.fn((table) => buildQueryBuilder(table)),
};

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => mockSupabaseClient),
}));

import {
  deserializeFromPhone,
  sortPreferredUserRows,
} from '../_lib/tenantHelper.js';
import { signAppSessionToken } from '../_lib/secureEnvHelper.js';
import loginHandler from './login.js';
import saveStateHandler from '../tenant/save-state.js';
import deleteRecordHandler from '../tenant/delete-record.js';

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    getHeader(name) {
      return this.headers[name.toLowerCase()];
    },
    setHeader(name, val) {
      this.headers[name.toLowerCase()] = val;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    end() {
      return this;
    },
  };
}

describe('Logistics non-Admin login & Dispatcher RBAC enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.usersRows = [];
    mocks.profilesRows = [];
    mocks.tenantRow = {
      id: 'rona_atlantic',
      name: 'RONA Atlantic Logistics',
      code: 'RONA',
      description: 'Atlantic region logistics',
      logoBadge: '🏢',
      regionalFocus: 'Atlantic Canada',
      primaryColor: 'blue',
    };
    mocks.kvRow = {
      key: 'tenant_state_rona_atlantic',
      value: {
        branches: [{ id: 'BR-1', name: 'Existing Branch' }],
        trucks: [{ id: 'TRK-1', name: 'Existing Truck' }],
        users: [{ id: 'USR-1', name: 'Existing User' }],
        deliveries: [],
      },
    };
    mocks.upserts = [];
    mocks.deletes = [];
    mocks.signInWithPassword.mockResolvedValue({ data: null, error: { message: 'Invalid login credentials' } });
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { message: 'Invalid JWT' } });
  });

  it('trims CHAR(N) padded fields and orders active primary-tenant rows ahead of inactive/system duplicates', () => {
    const sorted = sortPreferredUserRows([
      {
        id: 'USR-1930',
        tenantId: 'system-admin-tenant   ',
        name: 'Baljeet Singh   ',
        email: 'baljeet.singh@ronadartmouth.ca   ',
        role: 'Dispatcher   ',
        roles: ['Dispatcher   ', 'Picker   '],
        password: 'ProSpaces2026!      ',
        status: 'Active   ',
        phone: '902-555-0100 ||pw:OldPass   ||status:Active   ',
      },
      {
        id: 'USR-0000',
        tenantId: 'rona_atlantic',
        name: 'Baljeet Old',
        email: 'baljeet.singh@ronadartmouth.ca',
        role: 'Dispatcher',
        password: 'ProSpaces2026!',
        status: 'Inactive  ',
      },
      {
        id: 'USR-8446',
        tenantId: '34638283-7b3d-47e2-bec8-a9e600e28c4a   ',
        name: 'Baljeet Singh   ',
        email: 'baljeet.singh@ronadartmouth.ca   ',
        role: 'Dispatcher   ',
        roles: ['Dispatcher   ', 'Picker   '],
        password: 'ProSpaces2026!      ',
        status: 'Active   ',
        phone: '902-555-0199 ||pw:BaljeetPass!   ||roles:Dispatcher , Picker ',
      },
    ]);

    expect(sorted.map((u) => u.id)).toEqual(['USR-8446', 'USR-1930', 'USR-0000']);
    const primary = deserializeFromPhone(sorted[0]);
    expect(primary.password).toBe('BaljeetPass!');
    expect(primary.status).toBe('Active');
    expect(primary.role).toBe('Dispatcher');
    expect(primary.roles).toEqual(['Dispatcher', 'Picker']);
    expect(primary.tenantId).toBe('34638283-7b3d-47e2-bec8-a9e600e28c4a');
  });

  it('authenticates a non-Admin Dispatcher with CHAR-padded password in LIVE /api/auth/login', async () => {
    mocks.usersRows = [
      {
        id: 'USR-1930',
        tenantId: 'system-admin-tenant',
        name: 'Baljeet Singh',
        email: 'baljeet.singh@ronadartmouth.ca',
        role: 'Dispatcher',
        password: 'WrongPassword',
        status: 'Active',
      },
      {
        id: 'USR-8446',
        tenantId: '34638283-7b3d-47e2-bec8-a9e600e28c4a',
        name: 'Baljeet Singh  ',
        email: 'baljeet.singh@ronadartmouth.ca ',
        role: 'Dispatcher  ',
        roles: ['Dispatcher ', 'Picker '],
        password: 'Baljeet2026!      ',
        status: 'Active  ',
        associatedStoreId: 'RONA-03510  ',
        phone: '902-555-0199 ||pw:Baljeet2026!   ||status:Active  ',
      },
    ];

    const req = {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: 'https://app.example.com' },
      body: {
        email: 'baljeet.singh@ronadartmouth.ca',
        password: 'Baljeet2026!',
      },
    };
    const res = createResponse();

    await loginHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.found).toBe(true);
    expect(res.body.user.id).toBe('USR-8446');
    expect(res.body.user.role).toBe('Dispatcher');
    expect(res.body.user.roles).toEqual(['Dispatcher', 'Picker']);
    expect(res.body.appToken).toMatch(/^hs1\./);
    expect(res.body.tenant.id).toBe('rona_atlantic');
    expect(res.headers['set-cookie']).toContain('prospaces_app_session=');
  });

  it('enriches operational Dispatcher role from users without ever escalating standard_user to Admin', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: {
        user: {
          id: 'sb-user-1',
          email: 'driver.ops@ronadartmouth.ca',
          user_metadata: { name: 'Ops User' },
        },
        session: { access_token: 'header.payload.sig' },
      },
      error: null,
    });
    mocks.profilesRows = [
      { id: 'sb-user-1', name: 'Ops User', role: 'standard_user', organization_id: 'rona_atlantic' },
    ];
    mocks.usersRows = [
      {
        id: 'USR-999',
        tenantId: 'rona_atlantic',
        email: 'driver.ops@ronadartmouth.ca',
        role: 'Admin',
        roles: ['Admin', 'Driver'],
        status: 'Active',
      },
    ];

    const req = {
      method: 'POST',
      headers: { host: 'localhost:3000' },
      body: { email: 'driver.ops@ronadartmouth.ca', password: 'SomePassword1!' },
    };
    const res = createResponse();

    await loginHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.user.role).toBe('standard_user');
    expect(res.body.user.roles).toEqual(['Driver']);
  });

  it('returns an actionable error instead of generic wrong-password for passwordless roster rows', async () => {
    mocks.usersRows = [
      {
        id: 'USR-21607',
        tenantId: 'rona_atlantic',
        email: 'george.campbell@ronaatlantic.ca',
        role: 'SUPER_ADMIN',
        password: '',
        status: 'Active',
      },
    ];

    const req = {
      method: 'POST',
      headers: { host: 'localhost:3000' },
      body: { email: 'george.campbell@ronaatlantic.ca', password: 'SomePassword1!' },
    };
    const res = createResponse();

    await loginHandler(req, res);

    expect(res.statusCode).toBe(401);
    expect(res.body.error).toContain('No login password is configured in Supabase');
  });

  it('rejects hardcoded fallback passwords for superadmin emails when Supabase Auth and DB reject them', async () => {
    const req = {
      method: 'POST',
      headers: { host: 'localhost:3000' },
      body: { email: 'george.campbell@prospaces.com', password: 'ProSpaces2026!' },
    };
    const res = createResponse();

    await loginHandler(req, res);

    expect(res.statusCode).toBe(401);
    expect(res.body.found).toBe(false);
  });

  it('blocks unauthenticated requests on save-state and delete-record with 401', async () => {
    const saveRes = createResponse();
    await saveStateHandler(
      {
        method: 'POST',
        headers: {},
        body: { tenantId: 'rona_atlantic', deliveries: [{ id: 'DEL-1' }] },
      },
      saveRes
    );
    expect(saveRes.statusCode).toBe(401);

    const delRes = createResponse();
    await deleteRecordHandler(
      {
        method: 'DELETE',
        headers: {},
        query: { table: 'deliveries', id: 'DEL-1', tenantId: 'rona_atlantic' },
      },
      delRes
    );
    expect(delRes.statusCode).toBe(401);
  });

  it('denies Dispatcher access to Admin collections on save-state and delete-record while permitting delivery operations', async () => {
    const dispatcherToken = signAppSessionToken({
      sub: 'USR-8446',
      email: 'baljeet.singh@ronadartmouth.ca',
      role: 'Dispatcher',
      organizationId: '34638283-7b3d-47e2-bec8-a9e600e28c4a',
    });

    // 1. Dispatcher attempting admin-only payload (users/trucks/branches, no deliveries) -> 403
    const adminSaveRes = createResponse();
    await saveStateHandler(
      {
        method: 'POST',
        headers: { 'x-app-session': dispatcherToken, 'x-requested-with': 'XMLHttpRequest' },
        body: {
          tenantId: 'rona_atlantic',
          users: [{ id: 'USR-2', email: 'new@ronadartmouth.ca', role: 'Admin' }],
          deliveries: [],
        },
      },
      adminSaveRes
    );
    expect(adminSaveRes.statusCode).toBe(403);

    // 2. Dispatcher deleting users / branches / trucks -> 403
    for (const table of ['users', 'branches', 'trucks']) {
      const delAdminRes = createResponse();
      await deleteRecordHandler(
        {
          method: 'DELETE',
          headers: { 'x-app-session': dispatcherToken, 'x-requested-with': 'XMLHttpRequest' },
          query: { table, id: 'REC-1', tenantId: 'rona_atlantic' },
        },
        delAdminRes
      );
      expect(delAdminRes.statusCode).toBe(403);
    }

    // 3. Dispatcher saving deliveries -> 200 and does NOT mutate branches/trucks/users tables
    const deliverySaveRes = createResponse();
    await saveStateHandler(
      {
        method: 'POST',
        headers: { 'x-app-session': dispatcherToken, 'x-requested-with': 'XMLHttpRequest' },
        body: {
          tenantId: 'rona_atlantic',
          branches: [{ id: 'BR-TAMPER', name: 'Tamper' }],
          trucks: [{ id: 'TRK-TAMPER', name: 'Tamper' }],
          users: [{ id: 'USR-TAMPER', email: 'tamper@rona.ca', role: 'Admin' }],
          deliveries: [{ id: 'DEL-101', customerName: 'Acme Builders', status: 'REGISTERED' }],
        },
      },
      deliverySaveRes
    );
    expect(deliverySaveRes.statusCode).toBe(200);
    expect(mocks.upserts.map((u) => u.table)).toEqual(['deliveries', 'kv_store_8405be07']);
    const kvUpsert = mocks.upserts.find((u) => u.table === 'kv_store_8405be07');
    expect(kvUpsert.payload.value.branches).toEqual([{ id: 'BR-1', name: 'Existing Branch' }]);
    expect(kvUpsert.payload.value.trucks).toEqual([{ id: 'TRK-1', name: 'Existing Truck' }]);
    expect(kvUpsert.payload.value.users).toEqual([{ id: 'USR-1', name: 'Existing User' }]);
    expect(kvUpsert.payload.value.deliveries).toHaveLength(1);

    // 4. Dispatcher deleting deliveries -> 200
    const delDeliveryRes = createResponse();
    await deleteRecordHandler(
      {
        method: 'DELETE',
        headers: { 'x-app-session': dispatcherToken, 'x-requested-with': 'XMLHttpRequest' },
        query: { table: 'deliveries', id: 'DEL-101', tenantId: 'rona_atlantic' },
      },
      delDeliveryRes
    );
    expect(delDeliveryRes.statusCode).toBe(200);
    expect(mocks.deletes).toHaveLength(1);
    expect(mocks.deletes[0].table).toBe('deliveries');
  });
});
