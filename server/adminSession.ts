import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  loadClaimedAdminRecord,
  saveClaimedAdminRecord,
  type ClaimedAdminRecord,
} from './supabaseStore.ts';

// Lazy HMAC signing secret so dotenv.config() loads before first read
let cachedSessionSecret: string | null = null;

function getSessionSecret(): string {
  if (cachedSessionSecret) return cachedSessionSecret;
  cachedSessionSecret =
    process.env.ADMIN_SESSION_SECRET && process.env.ADMIN_SESSION_SECRET.length >= 16
      ? process.env.ADMIN_SESSION_SECRET
      : crypto.randomBytes(32).toString('hex');
  return cachedSessionSecret;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

const revokedTokenIds = new Set<string>();
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const registerAttempts = new Map<string, { count: number; resetAt: number }>();

export function getEnvAdmin(): { adminId: string; password: string } | null {
  const password = (process.env.HOST_ADMIN_PASSWORD || '').trim();
  if (!password) return null;
  const adminId = (process.env.HOST_ADMIN_ID || 'admin').trim();
  return { adminId, password };
}

export function hashPasswordScrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

export function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function createAdminToken(adminId: string): string {
  const payload = {
    jti: crypto.randomBytes(16).toString('hex'),
    sub: adminId,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verifyAdminToken(token: string): { adminId: string; jti: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  if (!safeEqualStrings(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as {
      jti?: string;
      sub?: string;
      exp?: number;
    };
    if (!parsed.jti || !parsed.sub || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    if (revokedTokenIds.has(parsed.jti)) return null;
    return { adminId: parsed.sub, jti: parsed.jti };
  } catch {
    return null;
  }
}

export function revokeAdminToken(token: string): void {
  const verified = verifyAdminToken(token);
  if (verified) {
    revokedTokenIds.add(verified.jti);
  }
}

export function getBearerTokenFromHeaders(
  headers: IncomingMessage['headers']
): string | null {
  const header = headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

export function verifyRequestAdmin(
  headers: IncomingMessage['headers']
): { adminId: string; jti: string } | null {
  const token = getBearerTokenFromHeaders(headers);
  if (!token) return null;
  return verifyAdminToken(token);
}

export function getClientIpFromRequest(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkBucket(
  bucket: Map<string, { count: number; resetAt: number }>,
  ip: string,
  maxAttempts: number
): boolean {
  const now = Date.now();
  const entry = bucket.get(ip);
  if (!entry || now > entry.resetAt) {
    bucket.set(ip, { count: 0, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  return entry.count < maxAttempts;
}

function recordBucket(
  bucket: Map<string, { count: number; resetAt: number }>,
  ip: string
): void {
  const now = Date.now();
  const entry = bucket.get(ip);
  if (!entry || now > entry.resetAt) {
    bucket.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

export function canAttemptAdminAuth(ip: string): boolean {
  return checkBucket(loginAttempts, ip, 10);
}

export function recordAdminAuthFailure(ip: string): void {
  recordBucket(loginAttempts, ip);
}

export function canRegisterGuest(ip: string): boolean {
  return checkBucket(registerAttempts, ip, 30);
}

export function recordGuestRegistration(ip: string): void {
  recordBucket(registerAttempts, ip);
}

export async function getAdminAuthStatus(): Promise<{
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
}> {
  if (getEnvAdmin()) {
    return { configured: true, source: 'env' };
  }
  const claimed = await loadClaimedAdminRecord();
  if (claimed) {
    return { configured: true, source: 'claimed' };
  }
  return { configured: false, source: 'none' };
}

export async function claimFirstRunAdmin(
  adminId: string,
  password: string
): Promise<{ ok: true; token: string; adminId: string } | { ok: false; status: number; error: string }> {
  if (getEnvAdmin() || (await loadClaimedAdminRecord())) {
    return {
      ok: false,
      status: 409,
      error: 'Admin credentials are already configured. Please sign in instead.',
    };
  }

  if (adminId.length < 3 || adminId.length > 50 || !/^[a-zA-Z0-9._@-]+$/.test(adminId)) {
    return {
      ok: false,
      status: 400,
      error: 'Admin ID must be 3–50 characters using letters, numbers, dots, @, _ or -.',
    };
  }
  if (password.length < 6 || password.length > 128) {
    return {
      ok: false,
      status: 400,
      error: 'Password must be between 6 and 128 characters.',
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPasswordScrypt(password, salt);
  const record: ClaimedAdminRecord = { adminId, salt, passwordHash };
  await saveClaimedAdminRecord(record);

  return { ok: true, token: createAdminToken(adminId), adminId };
}

export async function authenticateAdminLogin(
  adminId: string,
  password: string,
  ip: string
): Promise<{ ok: true; token: string; adminId: string } | { ok: false; status: number; error: string }> {
  if (!adminId || !password) {
    return { ok: false, status: 400, error: 'Please enter both Admin ID and Password.' };
  }

  const envAdmin = getEnvAdmin();
  if (envAdmin) {
    const idMatches = safeEqualStrings(adminId.toLowerCase(), envAdmin.adminId.toLowerCase());
    const passMatches = safeEqualStrings(password, envAdmin.password);
    if (!idMatches || !passMatches) {
      recordAdminAuthFailure(ip);
      return { ok: false, status: 401, error: 'Invalid Admin ID or Password.' };
    }
    return { ok: true, token: createAdminToken(envAdmin.adminId), adminId: envAdmin.adminId };
  }

  const claimed = await loadClaimedAdminRecord();
  if (!claimed) {
    return {
      ok: false,
      status: 400,
      error:
        'Admin credentials have not been set up yet. Please create your Admin ID and Password first.',
    };
  }

  const idMatches = safeEqualStrings(adminId.toLowerCase(), claimed.adminId.toLowerCase());
  const computedHash = hashPasswordScrypt(password, claimed.salt);
  const passMatches = safeEqualStrings(computedHash, claimed.passwordHash);

  if (!idMatches || !passMatches) {
    recordAdminAuthFailure(ip);
    return { ok: false, status: 401, error: 'Invalid Admin ID or Password.' };
  }

  return { ok: true, token: createAdminToken(claimed.adminId), adminId: claimed.adminId };
}
