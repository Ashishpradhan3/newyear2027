import type { GuestRecord } from '../types';

// In-memory Admin Bearer token session (never persisted in localStorage/sessionStorage)
let adminBearerToken: string | null = null;
let adminSessionId: string | null = null;

export interface AdminStatusResponse {
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
}

export async function fetchAdminStatus(): Promise<AdminStatusResponse> {
  const res = await fetch('/api/admin/status');
  if (!res.ok) {
    throw new Error('Could not check admin login status.');
  }
  return (await res.json()) as AdminStatusResponse;
}

export async function setupAdminCredentials(
  adminId: string,
  password: string
): Promise<{ adminId: string; token: string }> {
  const res = await fetch('/api/admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminId, password }),
  });
  const data = (await res.json()) as { token?: string; adminId?: string; error?: string };
  if (!res.ok || !data.token || !data.adminId) {
    throw new Error(data.error || 'Could not configure admin credentials.');
  }
  adminBearerToken = data.token;
  adminSessionId = data.adminId;
  return { adminId: data.adminId, token: data.token };
}

export async function loginAdminWithPassword(
  adminId: string,
  password: string
): Promise<{ adminId: string; token: string }> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminId, password }),
  });
  const data = (await res.json()) as { token?: string; adminId?: string; error?: string };
  if (!res.ok || !data.token || !data.adminId) {
    throw new Error(data.error || 'Invalid Admin ID or Password.');
  }
  adminBearerToken = data.token;
  adminSessionId = data.adminId;
  return { adminId: data.adminId, token: data.token };
}

export async function verifyAdminSession(): Promise<string | null> {
  if (!adminBearerToken) return null;
  const res = await fetch('/api/admin/verify', {
    headers: { Authorization: `Bearer ${adminBearerToken}` },
  });
  if (!res.ok) {
    adminBearerToken = null;
    adminSessionId = null;
    return null;
  }
  const data = (await res.json()) as { authenticated?: boolean; adminId?: string };
  if (!data.authenticated || !data.adminId) {
    adminBearerToken = null;
    adminSessionId = null;
    return null;
  }
  adminSessionId = data.adminId;
  return data.adminId;
}

export async function logoutAdminSession(): Promise<void> {
  if (adminBearerToken) {
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminBearerToken}` },
      });
    } catch {
      // Ignore network errors during logout
    }
  }
  adminBearerToken = null;
  adminSessionId = null;
}

export function getAdminSessionId(): string | null {
  return adminSessionId;
}

function getAuthHeaders(): HeadersInit {
  if (!adminBearerToken) {
    throw new Error('Admin sign-in required.');
  }
  return {
    Authorization: `Bearer ${adminBearerToken}`,
    'Content-Type': 'application/json',
  };
}

export async function fetchAdminGuests(): Promise<GuestRecord[]> {
  const res = await fetch('/api/admin/guests', {
    headers: getAuthHeaders(),
  });
  const data = (await res.json()) as { guests?: GuestRecord[]; error?: string };
  if (!res.ok || !Array.isArray(data.guests)) {
    throw new Error(data.error || 'Could not load guest list.');
  }
  return data.guests;
}

export interface CheckInUpdatePayload {
  addCount?: number;
  checkedInCount?: number;
  checkedIn?: boolean;
}

export async function setGuestCheckInAsAdmin(
  passId: string,
  update: boolean | CheckInUpdatePayload
): Promise<GuestRecord> {
  const payload: CheckInUpdatePayload =
    typeof update === 'boolean' ? { checkedIn: update } : update;

  const res = await fetch(`/api/admin/guests/${encodeURIComponent(passId)}/checkin`, {
    method: 'PATCH',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { guest?: GuestRecord; error?: string };
  if (!res.ok || !data.guest) {
    throw new Error(data.error || 'Could not update check-in status.');
  }
  return data.guest;
}

export async function deleteGuestAsAdmin(passId: string): Promise<void> {
  const res = await fetch(`/api/admin/guests/${encodeURIComponent(passId)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Could not delete guest record.');
  }
}
