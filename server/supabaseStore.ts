import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface CheckInLogEntry {
  count: number;
  totalAfter: number;
  at: string;
  action: 'enter' | 'set' | 'reset';
}

export interface CheckInUpdateInput {
  addCount?: number;
  checkedInCount?: number;
  checkedIn?: boolean;
}

export interface StoredGuest {
  passId: string;
  guestName: string;
  familyName: string;
  memberCount: number;
  kidsCount: number;
  empCode: string;
  department: string;
  memberNames: string[];
  kidNames: string[];
  foodPreference: 'Veg' | 'Non-Veg' | 'Both' | 'Jain';
  phone: string;
  note: string;
  checkedIn: boolean;
  checkedInAt: string | null;
  checkedInCount: number;
  checkInLogs: CheckInLogEntry[];
  syncedToGoogle: boolean;
  source: 'web_form' | 'google_form' | 'host_manual';
  createdAt: string;
}

export interface ClaimedAdminRecord {
  adminId: string;
  salt: string;
  passwordHash: string;
}

interface SupabaseGuestRow {
  pass_id: string;
  guest_name: string;
  family_name: string;
  member_count: number;
  kids_count: number;
  emp_code: string;
  department: string;
  member_names: string[] | null;
  kid_names: string[] | null;
  food_preference: string;
  phone: string;
  note: string;
  checked_in: boolean;
  checked_in_at: string | null;
  checked_in_count?: number | null;
  check_in_logs?: unknown;
  source: string;
  created_at: string;
}

interface SupabaseAdminRow {
  id: string;
  admin_id: string;
  salt: string;
  password_hash: string;
}

const PASS_ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PASS_ID_REGEX = /^[A-Z0-9-]{6,32}$/;
const PROJECT_ID_REGEX = /^[a-z0-9]{10,40}$/;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const GUESTS_FILE = path.resolve(DATA_DIR, 'guests.json');
const GUESTS_TMP_FILE = path.resolve(DATA_DIR, 'guests.json.tmp');
const ADMIN_CONFIG_FILE = path.resolve(DATA_DIR, 'admin_config.json');
const ADMIN_CONFIG_TMP_FILE = path.resolve(DATA_DIR, 'admin_config.json.tmp');

if (
  !GUESTS_FILE.startsWith(DATA_DIR + path.sep) ||
  !GUESTS_TMP_FILE.startsWith(DATA_DIR + path.sep) ||
  !ADMIN_CONFIG_FILE.startsWith(DATA_DIR + path.sep) ||
  !ADMIN_CONFIG_TMP_FILE.startsWith(DATA_DIR + path.sep)
) {
  throw new Error('Invalid data storage path configuration.');
}

let cachedClient: { cacheKey: string; client: SupabaseClient } | null = null;
let localGuestsCache: StoredGuest[] | null = null;
let localClaimedAdmin: ClaimedAdminRecord | null = null;

function cleanEnvValue(value: string | undefined): string {
  return (value || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

function resolveSupabaseUrl(): string | null {
  const rawUrl = cleanEnvValue(process.env.SUPABASE_URL);
  const rawProjectId = cleanEnvValue(process.env.SUPABASE_PROJECT_ID).toLowerCase();

  let candidate = rawUrl;
  if (!candidate && rawProjectId && PROJECT_ID_REGEX.test(rawProjectId)) {
    candidate = `https://${rawProjectId}.supabase.co`;
  }
  if (!candidate) return null;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('.supabase.co') && !host.endsWith('.supabase.in')) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function resolveSupabaseKey(): string | null {
  const candidates = [
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_ANON_KEY,
  ];
  for (const key of candidates) {
    const cleaned = cleanEnvValue(key);
    if (cleaned) return cleaned;
  }
  return null;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(resolveSupabaseUrl() && resolveSupabaseKey());
}

function getSupabaseClient(): SupabaseClient | null {
  const url = resolveSupabaseUrl();
  const key = resolveSupabaseKey();
  if (!url || !key) {
    cachedClient = null;
    return null;
  }
  const cacheKey = `${url}|${key}`;
  if (cachedClient && cachedClient.cacheKey === cacheKey) {
    return cachedClient.client;
  }
  const client = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedClient = { cacheKey, client };
  return client;
}

function translateSupabaseError(error: {
  code?: string;
  message?: string;
  details?: string;
}): Error {
  const code = error.code || '';
  const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();

  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  ) {
    return new Error(
      'Supabase table "public.guests" is not created yet. Open Supabase -> SQL Editor, run the SQL setup script, then retry.'
    );
  }
  if (code === '42501' || msg.includes('row-level security') || msg.includes('permission denied')) {
    return new Error(
      'Supabase Row Level Security blocked this request. Configure SUPABASE_SERVICE_ROLE_KEY in your server environment secrets.'
    );
  }
  if (msg.includes('enotfound') || msg.includes('fetch failed') || msg.includes('econnrefused')) {
    return new Error(
      'Cannot reach your Supabase URL (project may have been deleted, paused, or mistyped). Copy the active Project URL from Supabase -> Project Settings -> Data API and update SUPABASE_URL in Settings -> Secrets.'
    );
  }
  if (msg.includes('invalid api key') || msg.includes('jwt') || msg.includes('unauthorized')) {
    return new Error(
      'Supabase rejected the API key. Check that SUPABASE_SERVICE_ROLE_KEY matches your active Supabase project.'
    );
  }
  if (code === '42703' || code === 'PGRST204' || msg.includes('checked_in_count') || msg.includes('check_in_logs')) {
    return new Error(
      'Supabase needs the partial entry columns. Open Supabase -> SQL Editor, run the ALTER TABLE update from supabase/schema.sql, then retry.'
    );
  }
  return new Error('Database operation failed. Please verify your Supabase configuration and try again.');
}

function sanitizeCheckInLogs(value: unknown): CheckInLogEntry[] {
  if (!Array.isArray(value)) return [];
  const logs: CheckInLogEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const count = Number(raw.count);
    const totalAfter = Number(raw.totalAfter);
    const at = typeof raw.at === 'string' ? raw.at : '';
    const action =
      raw.action === 'enter' || raw.action === 'set' || raw.action === 'reset'
        ? raw.action
        : 'enter';
    if (Number.isFinite(count) && Number.isFinite(totalAfter) && at) {
      logs.push({
        count: Math.round(count),
        totalAfter: Math.max(0, Math.round(totalAfter)),
        at,
        action,
      });
    }
    if (logs.length >= 30) break;
  }
  return logs;
}

function normalizeStoredGuest(guest: StoredGuest): StoredGuest {
  const memberCount = Math.max(1, Number(guest.memberCount) || 1);
  const kidsCount = Math.max(0, Number(guest.kidsCount) || 0);
  const totalRegistered = memberCount + kidsCount;
  const checkedInCount =
    typeof guest.checkedInCount === 'number' && Number.isFinite(guest.checkedInCount)
      ? Math.max(0, Math.min(totalRegistered, Math.round(guest.checkedInCount)))
      : guest.checkedIn
        ? totalRegistered
        : 0;
  return {
    ...guest,
    memberCount,
    kidsCount,
    checkedIn: checkedInCount > 0,
    checkedInCount,
    checkInLogs: sanitizeCheckInLogs(guest.checkInLogs),
  };
}

function rowToGuest(row: SupabaseGuestRow): StoredGuest {
  const allowedFood = new Set(['Veg', 'Non-Veg', 'Both', 'Jain']);
  const food = allowedFood.has(row.food_preference)
    ? (row.food_preference as StoredGuest['foodPreference'])
    : 'Veg';
  const allowedSources = new Set(['web_form', 'google_form', 'host_manual']);
  const source = allowedSources.has(row.source)
    ? (row.source as StoredGuest['source'])
    : 'web_form';

  const memberCount = Math.max(1, Number(row.member_count) || 1);
  const kidsCount = Math.max(0, Number(row.kids_count) || 0);
  const totalRegistered = memberCount + kidsCount;
  const rawCount = row.checked_in_count;
  const checkedInCount =
    typeof rawCount === 'number' && Number.isFinite(rawCount)
      ? Math.max(0, Math.min(totalRegistered, Math.round(rawCount)))
      : row.checked_in
        ? totalRegistered
        : 0;

  return {
    passId: row.pass_id,
    guestName: row.guest_name,
    familyName: row.family_name,
    memberCount,
    kidsCount,
    empCode: row.emp_code || '',
    department: row.department || '',
    memberNames: Array.isArray(row.member_names) ? row.member_names : [],
    kidNames: Array.isArray(row.kid_names) ? row.kid_names : [],
    foodPreference: food,
    phone: row.phone || '',
    note: row.note || '',
    checkedIn: checkedInCount > 0,
    checkedInAt: row.checked_in_at || null,
    checkedInCount,
    checkInLogs: sanitizeCheckInLogs(row.check_in_logs),
    syncedToGoogle: false,
    source,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function loadLocalGuests(): StoredGuest[] {
  if (localGuestsCache) return localGuestsCache;
  try {
    if (fs.existsSync(GUESTS_FILE)) {
      const raw = fs.readFileSync(GUESTS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        localGuestsCache = (parsed as StoredGuest[]).map(normalizeStoredGuest);
        return localGuestsCache;
      }
    }
  } catch {
    // Fall back to empty in-memory array on read-only environments
  }
  localGuestsCache = [];
  return localGuestsCache;
}

function saveLocalGuests(guests: StoredGuest[]): void {
  localGuestsCache = guests;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(GUESTS_TMP_FILE, JSON.stringify(guests, null, 2), 'utf8');
    fs.renameSync(GUESTS_TMP_FILE, GUESTS_FILE);
  } catch {
    // Serverless read-only filesystems keep in-memory state until Supabase secrets are set
  }
}

export function normalizePassId(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
}

function generateServerPassId(): string {
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += PASS_ID_CHARS[bytes[i] % PASS_ID_CHARS.length];
  }
  return `NY27-${suffix}`;
}

function sanitizeStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const clean: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      const trimmed = item.trim().slice(0, maxLen);
      if (trimmed) clean.push(trimmed);
    }
    if (clean.length >= maxItems) break;
  }
  return clean;
}

export function toPublicPass(guest: StoredGuest) {
  const normalized = normalizeStoredGuest(guest);
  return {
    passId: normalized.passId,
    guestName: normalized.guestName,
    familyName: normalized.familyName,
    memberCount: normalized.memberCount,
    kidsCount: normalized.kidsCount,
    empCode: normalized.empCode,
    department: normalized.department,
    memberNames: normalized.memberNames,
    kidNames: normalized.kidNames,
    foodPreference: normalized.foodPreference,
    checkedIn: normalized.checkedIn,
    checkedInAt: normalized.checkedInAt,
    checkedInCount: normalized.checkedInCount,
    checkInLogs: normalized.checkInLogs,
    syncedToGoogle: normalized.syncedToGoogle,
    source: normalized.source,
    createdAt: normalized.createdAt,
  };
}

export async function createGuestRecord(body: Record<string, unknown>): Promise<StoredGuest> {
  const guestName = typeof body.guestName === 'string' ? body.guestName.trim().slice(0, 80) : '';
  if (guestName.length < 2) {
    throw new Error('Full Name is required.');
  }

  const familyName =
    typeof body.familyName === 'string' && body.familyName.trim()
      ? body.familyName.trim().slice(0, 80)
      : guestName;
  const rawMembers = Number(body.memberCount);
  const memberCount = Number.isFinite(rawMembers)
    ? Math.max(1, Math.min(20, Math.round(rawMembers)))
    : 1;
  const rawKids = Number(body.kidsCount ?? 0);
  const kidsCount = Number.isFinite(rawKids) ? Math.max(0, Math.min(15, Math.round(rawKids))) : 0;
  const empCode = typeof body.empCode === 'string' ? body.empCode.trim().slice(0, 40) : '';
  if (!empCode) {
    throw new Error('Employee Code is required.');
  }
  const department = typeof body.department === 'string' ? body.department.trim().slice(0, 80) : '';
  if (department.length < 2) {
    throw new Error('Department is required.');
  }
  const memberNames = sanitizeStringArray(body.memberNames, 20, 80);
  if (memberNames.length < Math.max(0, memberCount - 1)) {
    throw new Error('All accompanying member names are required.');
  }
  const kidNames = sanitizeStringArray(body.kidNames, 15, 80);
  if (kidNames.length < kidsCount) {
    throw new Error('All attending kid names are required.');
  }
  const allowedFood = new Set(['Veg', 'Non-Veg', 'Both', 'Jain']);
  const foodPreference = (
    typeof body.foodPreference === 'string' && allowedFood.has(body.foodPreference)
      ? body.foodPreference
      : 'Veg'
  ) as StoredGuest['foodPreference'];
  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 25) : '';
  if (!phone || phone.replace(/\D/g, '').length < 10) {
    throw new Error('A valid 10-digit Phone / WhatsApp number is required.');
  }
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';

  const client = getSupabaseClient();
  if (client) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const passId = generateServerPassId();
      const nowIso = new Date().toISOString();
      const { data, error } = await client
        .from('guests')
        .insert({
          pass_id: passId,
          guest_name: guestName,
          family_name: familyName,
          member_count: memberCount,
          kids_count: kidsCount,
          emp_code: empCode,
          department,
          member_names: memberNames,
          kid_names: kidNames,
          food_preference: foodPreference,
          phone,
          note,
          checked_in: false,
          checked_in_at: null,
          source: 'web_form',
          created_at: nowIso,
        })
        .select('*')
        .single<SupabaseGuestRow>();

      if (!error && data) {
        return rowToGuest(data);
      }
      if (error?.code === '23505') {
        continue; // Retry rare pass_id collision
      }
      if (error) {
        console.error('Supabase insert guest failed:', error.code || error.message);
        throw translateSupabaseError(error);
      }
    }
    throw new Error('Could not generate a unique Pass ID. Please try again.');
  }

  const guests = loadLocalGuests();
  let passId = generateServerPassId();
  while (guests.some((g) => g.passId === passId)) {
    passId = generateServerPassId();
  }

  const newRecord: StoredGuest = {
    passId,
    guestName,
    familyName,
    memberCount,
    kidsCount,
    empCode,
    department,
    memberNames,
    kidNames,
    foodPreference,
    phone,
    note,
    checkedIn: false,
    checkedInAt: null,
    checkedInCount: 0,
    checkInLogs: [],
    syncedToGoogle: false,
    source: 'web_form',
    createdAt: new Date().toISOString(),
  };

  saveLocalGuests([newRecord, ...guests]);
  return newRecord;
}

export async function findGuestByPassId(rawPassId: string): Promise<StoredGuest | null> {
  const normalized = normalizePassId(rawPassId);
  if (!PASS_ID_REGEX.test(normalized)) return null;

  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client
      .from('guests')
      .select('*')
      .eq('pass_id', normalized)
      .maybeSingle<SupabaseGuestRow>();

    if (error) {
      console.error('Supabase fetch pass failed:', error.code || error.message);
      throw translateSupabaseError(error);
    }
    return data ? rowToGuest(data) : null;
  }

  const guests = loadLocalGuests();
  return guests.find((g) => g.passId === normalized) ?? null;
}

export async function listAllGuests(): Promise<StoredGuest[]> {
  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client
      .from('guests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1000)
      .returns<SupabaseGuestRow[]>();

    if (error) {
      console.error('Supabase list guests failed:', error.code || error.message);
      throw translateSupabaseError(error);
    }
    return (data || []).map(rowToGuest);
  }

  return [...loadLocalGuests()];
}

function computeNextCheckInState(
  current: StoredGuest,
  input: CheckInUpdateInput | boolean
): {
  checkedIn: boolean;
  checkedInAt: string | null;
  checkedInCount: number;
  checkInLogs: CheckInLogEntry[];
} {
  const totalRegistered = Math.max(1, current.memberCount + current.kidsCount);
  const currentCount = Math.max(0, Math.min(totalRegistered, current.checkedInCount));
  const nowIso = new Date().toISOString();
  const prevLogs = sanitizeCheckInLogs(current.checkInLogs);

  const normalizedInput: CheckInUpdateInput =
    typeof input === 'boolean' ? { checkedIn: input } : input;

  let nextCount = currentCount;
  let logEntry: CheckInLogEntry | null = null;

  if (typeof normalizedInput.addCount === 'number' && Number.isFinite(normalizedInput.addCount)) {
    const requestedAdd = Math.round(normalizedInput.addCount);
    const remaining = Math.max(0, totalRegistered - currentCount);
    if (requestedAdd <= 0) {
      throw new Error('Please enter at least 1 guest to check in.');
    }
    if (remaining <= 0) {
      throw new Error(`All ${totalRegistered} registered guests are already checked in.`);
    }
    const actualAdd = Math.min(requestedAdd, remaining);
    nextCount = currentCount + actualAdd;
    logEntry = {
      count: actualAdd,
      totalAfter: nextCount,
      at: nowIso,
      action: 'enter',
    };
  } else if (
    typeof normalizedInput.checkedInCount === 'number' &&
    Number.isFinite(normalizedInput.checkedInCount)
  ) {
    nextCount = Math.max(0, Math.min(totalRegistered, Math.round(normalizedInput.checkedInCount)));
    const delta = nextCount - currentCount;
    logEntry = {
      count: delta,
      totalAfter: nextCount,
      at: nowIso,
      action: nextCount === 0 ? 'reset' : delta > 0 ? 'enter' : 'set',
    };
  } else {
    const fullCheckIn = Boolean(normalizedInput.checkedIn);
    nextCount = fullCheckIn ? totalRegistered : 0;
    const delta = nextCount - currentCount;
    logEntry = {
      count: fullCheckIn ? Math.max(delta, 0) : -currentCount,
      totalAfter: nextCount,
      at: nowIso,
      action: fullCheckIn ? 'enter' : 'reset',
    };
  }

  const nextLogs = logEntry ? [...prevLogs, logEntry].slice(-30) : prevLogs;
  return {
    checkedIn: nextCount > 0,
    checkedInAt: nextCount > 0 ? nowIso : null,
    checkedInCount: nextCount,
    checkInLogs: nextLogs,
  };
}

export async function updateGuestCheckIn(
  rawPassId: string,
  input: CheckInUpdateInput | boolean
): Promise<StoredGuest | null> {
  const normalized = normalizePassId(rawPassId);
  if (!PASS_ID_REGEX.test(normalized)) return null;

  const client = getSupabaseClient();
  if (client) {
    const existing = await findGuestByPassId(normalized);
    if (!existing) return null;

    const nextState = computeNextCheckInState(existing, input);

    const { data, error } = await client
      .from('guests')
      .update({
        checked_in: nextState.checkedIn,
        checked_in_at: nextState.checkedInAt,
        checked_in_count: nextState.checkedInCount,
        check_in_logs: nextState.checkInLogs,
      })
      .eq('pass_id', normalized)
      .select('*')
      .maybeSingle<SupabaseGuestRow>();

    if (error) {
      console.error('Supabase update check-in failed:', error.code || error.message);
      throw translateSupabaseError(error);
    }
    return data ? rowToGuest(data) : null;
  }

  const guests = loadLocalGuests();
  const idx = guests.findIndex((g) => g.passId === normalized);
  if (idx === -1) return null;

  const current = normalizeStoredGuest(guests[idx]);
  const nextState = computeNextCheckInState(current, input);

  const updated: StoredGuest = {
    ...current,
    checkedIn: nextState.checkedIn,
    checkedInAt: nextState.checkedInAt,
    checkedInCount: nextState.checkedInCount,
    checkInLogs: nextState.checkInLogs,
  };
  const next = [...guests];
  next[idx] = updated;
  saveLocalGuests(next);
  return updated;
}

export async function deleteGuestByPassId(rawPassId: string): Promise<boolean> {
  const normalized = normalizePassId(rawPassId);
  if (!PASS_ID_REGEX.test(normalized)) return false;

  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client
      .from('guests')
      .delete()
      .eq('pass_id', normalized)
      .select('pass_id');

    if (error) {
      console.error('Supabase delete guest failed:', error.code || error.message);
      throw translateSupabaseError(error);
    }
    return Array.isArray(data) && data.length > 0;
  }

  const guests = loadLocalGuests();
  const next = guests.filter((g) => g.passId !== normalized);
  if (next.length === guests.length) return false;
  saveLocalGuests(next);
  return true;
}

function loadLocalClaimedAdmin(): ClaimedAdminRecord | null {
  if (localClaimedAdmin) return localClaimedAdmin;
  try {
    if (fs.existsSync(ADMIN_CONFIG_FILE)) {
      const raw = fs.readFileSync(ADMIN_CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ClaimedAdminRecord>;
      if (
        typeof parsed.adminId === 'string' &&
        typeof parsed.salt === 'string' &&
        typeof parsed.passwordHash === 'string' &&
        parsed.adminId &&
        parsed.salt &&
        parsed.passwordHash
      ) {
        localClaimedAdmin = {
          adminId: parsed.adminId,
          salt: parsed.salt,
          passwordHash: parsed.passwordHash,
        };
        return localClaimedAdmin;
      }
    }
  } catch {
    // Ignore read errors on read-only serverless filesystems
  }
  return null;
}

function saveLocalClaimedAdmin(record: ClaimedAdminRecord): void {
  localClaimedAdmin = record;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(
      ADMIN_CONFIG_TMP_FILE,
      JSON.stringify(
        {
          adminId: record.adminId,
          salt: record.salt,
          passwordHash: record.passwordHash,
        },
        null,
        2
      ),
      'utf8'
    );
    fs.renameSync(ADMIN_CONFIG_TMP_FILE, ADMIN_CONFIG_FILE);
  } catch {
    // Read-only serverless environments rely on Supabase admin_config or HOST_ADMIN_PASSWORD env var
  }
}

export async function loadClaimedAdminRecord(): Promise<ClaimedAdminRecord | null> {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from('admin_config')
        .select('id, admin_id, salt, password_hash')
        .eq('id', 'primary')
        .maybeSingle<SupabaseAdminRow>();

      if (!error && data) {
        return {
          adminId: data.admin_id,
          salt: data.salt,
          passwordHash: data.password_hash,
        };
      }
    } catch {
      // Fall back to local store if admin_config table is not created yet
    }
  }
  return loadLocalClaimedAdmin();
}

export async function saveClaimedAdminRecord(record: ClaimedAdminRecord): Promise<void> {
  saveLocalClaimedAdmin(record);
  const client = getSupabaseClient();
  if (client) {
    try {
      await client.from('admin_config').upsert(
        {
          id: 'primary',
          admin_id: record.adminId,
          salt: record.salt,
          password_hash: record.passwordHash,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    } catch {
      // Keep local hashed fallback if admin_config table is not created yet
    }
  }
}
