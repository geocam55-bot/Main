/**
 * API Keys client — communicates with server endpoints for Enterprise API key management.
 */

import { projectId } from './supabase/info';
import { getEdgeFunctionHeaders, getServerHeaders } from './server-headers';

const BASE_URL = `https://${projectId}.supabase.co/functions/v1/make-server-8405be07`;

async function fetchApiKeysApi(path: string, init?: RequestInit): Promise<Response> {
  try {
    const serverHeaders = await getServerHeaders();
    const res = await fetch(`/api${path}`, {
      ...init,
      headers: { ...serverHeaders, ...(init?.headers as Record<string, string> | undefined) },
      credentials: 'same-origin',
    });
    if (res.status !== 404) {
      return res;
    }
  } catch {}

  const edgeHeaders = await getEdgeFunctionHeaders();
  return fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { ...edgeHeaders, ...(init?.headers as Record<string, string> | undefined) },
  });
}

// ── Types ───────────────────────────────────────────────────────────────

export interface ApiKeyMeta {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  status: 'active' | 'revoked';
  created_by_name: string;
}

export interface CreateKeyResult {
  key: ApiKeyMeta;
  raw_key: string;
}

// Available scopes for API keys
export const API_SCOPES = [
  { id: 'contacts:read', label: 'Contacts', description: 'Read contacts', group: 'Contacts' },
  { id: 'contacts:write', label: 'Contacts', description: 'Create/update contacts', group: 'Contacts' },
  { id: 'deals:read', label: 'Deals', description: 'Read deals', group: 'Deals' },
  { id: 'deals:write', label: 'Deals', description: 'Create/update deals', group: 'Deals' },
  { id: 'tasks:read', label: 'Tasks', description: 'Read tasks', group: 'Tasks' },
  { id: 'tasks:write', label: 'Tasks', description: 'Create/update tasks', group: 'Tasks' },
  { id: 'quotes:read', label: 'Quotes', description: 'Read quotes', group: 'Quotes' },
  { id: 'quotes:write', label: 'Quotes', description: 'Create/update quotes', group: 'Quotes' },
  { id: 'inventory:read', label: 'Inventory', description: 'Read inventory', group: 'Inventory' },
  { id: 'inventory:write', label: 'Inventory', description: 'Manage inventory', group: 'Inventory' },
  { id: 'users:read', label: 'Users', description: 'Read user list', group: 'Users' },
  { id: 'reports:read', label: 'Reports', description: 'Read reports', group: 'Reports' },
] as const;

// ── API calls ───────────────────────────────────────────────────────────

export async function listApiKeys(): Promise<ApiKeyMeta[]> {
  const res = await fetchApiKeysApi('/api-keys');
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to list API keys');
  }
  const data = await res.json();
  return data.keys || [];
}

export async function createApiKey(params: {
  name: string;
  scopes: string[];
  expires_in_days?: number;
}): Promise<CreateKeyResult> {
  const res = await fetchApiKeysApi('/api-keys', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to create API key');
  }
  return res.json();
}

export async function revokeApiKey(keyId: string): Promise<void> {
  const res = await fetchApiKeysApi(`/api-keys/${encodeURIComponent(keyId)}/revoke`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to revoke API key');
  }
}

export async function deleteApiKey(keyId: string): Promise<void> {
  const res = await fetchApiKeysApi(`/api-keys/${encodeURIComponent(keyId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to delete API key');
  }
}
