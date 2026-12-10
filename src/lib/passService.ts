import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import {
  DEFAULT_PARTY_CONFIG,
  JK_CEMENT_LOGO,
  PUBLIC_APP_URL,
  type DecodedQRPayload,
  type FoodPreference,
  type GuestPass,
  type GuestRecord,
  type GuestSource,
  type HostSettings,
  type PartyConfig,
  type PassContact,
} from '../types';
import {
  db,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
  handleFirestoreError,
  OperationType,
} from './firebase';

const PASS_ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generatePassId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += PASS_ID_CHARS[bytes[i] % PASS_ID_CHARS.length];
  }
  return `NY27-${suffix}`;
}

export function normalizePassId(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);
}

export function encodeQRPayload(pass: Pick<GuestPass, 'passId' | 'familyName' | 'guestName' | 'memberCount'>): string {
  return `${PUBLIC_APP_URL}/?pass=${encodeURIComponent(pass.passId)}`;
}

export function decodeQRPayload(rawText: string): DecodedQRPayload | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Format 1: Structured QR payload "NY27|NY27-XXXXXX|Family|Guest|Members"
  if (trimmed.startsWith('NY27|')) {
    const parts = trimmed.split('|');
    if (parts.length >= 2) {
      const passId = normalizePassId(parts[1]);
      if (passId.length >= 6) {
        return {
          passId,
          familyName: parts[2]?.trim() || undefined,
          guestName: parts[3]?.trim() || undefined,
          memberCount: parts[4] ? Number.parseInt(parts[4], 10) || undefined : undefined,
        };
      }
    }
  }

  // Format 2: Query parameter ?pass=NY27-XXXXXX (works even on malformed or doubled URLs)
  const queryMatch = trimmed.match(/[?&]pass=([A-Za-z0-9-]{6,32})/i);
  if (queryMatch?.[1]) {
    const passId = normalizePassId(decodeURIComponent(queryMatch[1]));
    if (passId.length >= 6) {
      return { passId };
    }
  }

  // Format 3: Standard URL with ?pass=...
  try {
    const url = new URL(trimmed);
    const paramPass = url.searchParams.get('pass');
    if (paramPass) {
      const passId = normalizePassId(paramPass);
      if (passId.length >= 6) {
        return { passId };
      }
    }
  } catch {
    // Not a valid single URL — continue checking for an embedded Pass ID
  }

  // Format 4: Embedded Pass ID anywhere in text/URL (e.g. NY27-A8K2P9)
  const embeddedMatch = trimmed.match(/\b(NY27-[A-Z0-9]{4,16})\b/i);
  if (embeddedMatch?.[1]) {
    return { passId: normalizePassId(embeddedMatch[1]) };
  }

  // Reject bare unrelated URLs (e.g. website links without a ?pass= parameter)
  if (/https?:\/\//i.test(trimmed) || trimmed.includes('.') || trimmed.includes('/')) {
    return null;
  }

  // Format 5: Direct manual Pass ID string (e.g., NY27-A8K2P9)
  const normalized = normalizePassId(trimmed);
  if (normalized.length >= 6 && /^[A-Z0-9-]+$/.test(normalized)) {
    return { passId: normalized };
  }

  return null;
}

export function formatTimestamp(ts?: Timestamp | string | null): string {
  if (!ts) return '—';
  try {
    const date =
      typeof ts === 'string'
        ? new Date(ts)
        : typeof ts.toDate === 'function'
          ? ts.toDate()
          : new Date(String(ts));
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

// --- Public Party Config ---

export async function getPartyConfig(): Promise<PartyConfig> {
  const path = 'party_config/main';
  try {
    const snap = await getDoc(doc(db, 'party_config', 'main'));
    if (!snap.exists()) {
      return DEFAULT_PARTY_CONFIG;
    }
    const data = snap.data() as Partial<PartyConfig>;
    return {
      ...DEFAULT_PARTY_CONFIG,
      ...data,
    };
  } catch (error) {
    // Gracefully fall back if offline/not created yet, while logging error context
    console.warn('Could not load party_config/main, using default:', error);
    return DEFAULT_PARTY_CONFIG;
  }
}

export async function savePartyConfig(config: Omit<PartyConfig, 'updatedAt'>): Promise<void> {
  const path = 'party_config/main';
  try {
    await setDoc(doc(db, 'party_config', 'main'), {
      eventTitle: config.eventTitle.trim().slice(0, 100),
      hostName: config.hostName.trim().slice(0, 80),
      eventDate: config.eventDate.trim().slice(0, 60),
      eventTime: config.eventTime.trim().slice(0, 60),
      venueName: config.venueName.trim().slice(0, 100),
      venueAddress: config.venueAddress.trim().slice(0, 200),
      dressCode: (config.dressCode || '').trim().slice(0, 80),
      welcomeNote: (config.welcomeNote || '').trim().slice(0, 300),
      googleFormUrl: (config.googleFormUrl || '').trim().slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Host Private Google Sync Settings ---

export async function getHostSettings(): Promise<HostSettings> {
  const path = 'host_settings/google_sync';
  try {
    const snap = await getDoc(doc(db, 'host_settings', 'google_sync'));
    if (!snap.exists()) return {};
    return snap.data() as HostSettings;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveHostSettings(settings: Omit<HostSettings, 'updatedAt'>): Promise<void> {
  const path = 'host_settings/google_sync';
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (settings.hostEmail !== undefined) payload.hostEmail = settings.hostEmail.trim().slice(0, 120);
    if (settings.googleFormId !== undefined) payload.googleFormId = settings.googleFormId.slice(0, 128);
    if (settings.googleFormUrl !== undefined) payload.googleFormUrl = settings.googleFormUrl.slice(0, 300);
    if (settings.googleFormEditUrl !== undefined) payload.googleFormEditUrl = settings.googleFormEditUrl.slice(0, 300);
    if (settings.googleSheetId !== undefined) payload.googleSheetId = settings.googleSheetId.slice(0, 128);
    if (settings.googleSheetUrl !== undefined) payload.googleSheetUrl = settings.googleSheetUrl.slice(0, 300);
    if (settings.googleSheetTabName !== undefined) payload.googleSheetTabName = settings.googleSheetTabName.slice(0, 100);

    await setDoc(doc(db, 'host_settings', 'google_sync'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Guest Registration (Atomic Split Collection Write) ---

export interface RegisterGuestInput {
  guestName: string;
  familyName: string;
  memberCount: number;
  kidsCount?: number;
  empCode?: string;
  department?: string;
  memberNames?: string[];
  kidNames?: string[];
  foodPreference?: FoodPreference;
  phone: string;
  note: string;
  source?: GuestSource;
  syncedToGoogle?: boolean;
}

export async function registerGuestPass(input: RegisterGuestInput): Promise<GuestRecord> {
  const sanitizedGuestName = input.guestName.trim().slice(0, 80);
  const sanitizedFamilyName = (input.familyName || input.guestName).trim().slice(0, 80);
  const sanitizedMembers = Math.max(1, Math.min(20, Math.round(input.memberCount)));
  const sanitizedKids = Math.max(0, Math.min(15, Math.round(input.kidsCount ?? 0)));
  const sanitizedEmpCode = (input.empCode ?? '').trim().slice(0, 40);
  const sanitizedDept = (input.department ?? '').trim().slice(0, 80);
  const sanitizedMemberNames = (input.memberNames ?? [])
    .map((n) => n.trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 20);
  const sanitizedKidNames = (input.kidNames ?? [])
    .map((n) => n.trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 15);
  const sanitizedFood: FoodPreference = input.foodPreference ?? 'Veg';
  const sanitizedPhone = input.phone.trim().slice(0, 25);
  const sanitizedNote = input.note.trim().slice(0, 200);
  const source: GuestSource = input.source ?? 'web_form';

  const res = await fetch('/api/guests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      guestName: sanitizedGuestName,
      familyName: sanitizedFamilyName,
      memberCount: sanitizedMembers,
      kidsCount: sanitizedKids,
      empCode: sanitizedEmpCode,
      department: sanitizedDept,
      memberNames: sanitizedMemberNames,
      kidNames: sanitizedKidNames,
      foodPreference: sanitizedFood,
      phone: sanitizedPhone,
      note: sanitizedNote,
    }),
  });

  const data = (await res.json()) as { pass?: GuestPass; error?: string };
  if (!res.ok || !data.pass) {
    throw new Error(data.error || 'Could not complete registration. Please try again.');
  }

  const createdPass = data.pass;

  // Best-effort cloud backup to Firestore using the same Pass ID
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'passes', createdPass.passId), {
      passId: createdPass.passId,
      guestName: sanitizedGuestName,
      familyName: sanitizedFamilyName,
      memberCount: sanitizedMembers,
      kidsCount: sanitizedKids,
      empCode: sanitizedEmpCode,
      department: sanitizedDept,
      memberNames: sanitizedMemberNames,
      kidNames: sanitizedKidNames,
      foodPreference: sanitizedFood,
      checkedIn: false,
      checkedInAt: null,
      syncedToGoogle: false,
      source,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'pass_contacts', createdPass.passId), {
      passId: createdPass.passId,
      phone: sanitizedPhone,
      note: sanitizedNote,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch {
    // Primary server registration succeeded; ignore secondary cloud mirror error
  }

  return {
    ...createdPass,
    phone: sanitizedPhone,
    note: sanitizedNote,
  };
}

// --- Pass Verification Lookup (Public Non-PII Get) ---

export async function getPassById(passId: string): Promise<GuestPass | null> {
  const normalized = normalizePassId(passId);
  if (normalized.length < 6) return null;

  const res = await fetch(`/api/guests/${encodeURIComponent(normalized)}`);
  if (res.ok) {
    const data = (await res.json()) as { pass?: GuestPass };
    if (data.pass) return data.pass;
  } else if (res.status >= 500) {
    let message = 'Could not reach guest database. Please try again.';
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody?.error) message = errBody.error;
    } catch {
      // Ignore JSON parse error
    }
    throw new Error(message);
  }

  // Secondary fallback lookup for legacy Firestore passes
  try {
    const snap = await getDoc(doc(db, 'passes', normalized));
    if (!snap.exists()) return null;
    return snap.data() as GuestPass;
  } catch {
    return null;
  }
}

// --- Host Admin Roster Operations ---

function getTimestampMillis(ts?: Timestamp | string | null): number {
  if (!ts) return Date.now();
  if (typeof ts !== 'string' && typeof ts.toMillis === 'function') {
    return ts.toMillis();
  }
  const parsed = Date.parse(String(ts));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function mergePassesAndContacts(
  passes: GuestPass[],
  contactsByPassId: Map<string, PassContact>
): GuestRecord[] {
  return passes
    .map((pass) => {
      const contact = contactsByPassId.get(pass.passId);
      return {
        ...pass,
        phone: contact?.phone ?? '',
        note: contact?.note ?? '',
      };
    })
    .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
}

export function formatFirestoreUserError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  let extracted = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string') {
      extracted = parsed.error;
    }
  } catch {
    // Not JSON-wrapped
  }

  const lower = extracted.toLowerCase();
  if (lower.includes('quota exceeded')) {
    return `Firestore daily free-tier quota was reached. Quota resets daily at midnight Pacific, or upgrade at https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIRESTORE_DATABASE_ID}/data?openUpgradeDialog=true`;
  }
  if (lower.includes('permission') || lower.includes('insufficient permissions')) {
    return 'Database permission denied. Please sign in on the Admin page and try again.';
  }
  if (lower.includes('offline') || lower.includes('unavailable') || lower.includes('network')) {
    return 'Unable to reach the cloud database right now. Please check your internet connection and retry.';
  }
  return extracted || 'Database request failed. Please try again.';
}

export async function listAllGuestsForHost(): Promise<GuestRecord[]> {
  const passesPath = 'passes';
  const contactsPath = 'pass_contacts';
  try {
    const passesQuery = query(collection(db, passesPath), limit(500));
    const contactsQuery = query(collection(db, contactsPath), limit(500));

    const [passesSnap, contactsSnap] = await Promise.all([
      getDocs(passesQuery),
      getDocs(contactsQuery),
    ]);

    const contactMap = new Map<string, PassContact>();
    contactsSnap.forEach((docSnap) => {
      const data = docSnap.data() as PassContact;
      contactMap.set(data.passId || docSnap.id, data);
    });

    const passes: GuestPass[] = [];
    passesSnap.forEach((docSnap) => {
      const data = docSnap.data() as GuestPass;
      passes.push({
        ...data,
        passId: data.passId || docSnap.id,
      });
    });

    return mergePassesAndContacts(passes, contactMap);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, passesPath);
  }
}

export function subscribeToHostGuests(
  onUpdate: (records: GuestRecord[]) => void,
  onError: (message: string) => void
): () => void {
  const passesPath = 'passes';
  const contactsPath = 'pass_contacts';

  let latestPasses: GuestPass[] = [];
  let latestContacts = new Map<string, PassContact>();
  let passesLoaded = false;

  const emit = () => {
    if (!passesLoaded) return;
    onUpdate(mergePassesAndContacts(latestPasses, latestContacts));
  };

  const reportError = (error: unknown, path: string) => {
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch (wrapped) {
      onError(formatFirestoreUserError(wrapped));
    }
  };

  const unsubPasses = onSnapshot(
    query(collection(db, passesPath), limit(500)),
    (snapshot) => {
      const nextPasses: GuestPass[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as GuestPass;
        nextPasses.push({
          ...data,
          passId: data.passId || docSnap.id,
        });
      });
      latestPasses = nextPasses;
      passesLoaded = true;
      emit();
    },
    (error) => {
      reportError(error, passesPath);
    }
  );

  const unsubContacts = onSnapshot(
    query(collection(db, contactsPath), limit(500)),
    (snapshot) => {
      const nextContacts = new Map<string, PassContact>();
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as PassContact;
        nextContacts.set(data.passId || docSnap.id, data);
      });
      latestContacts = nextContacts;
      emit();
    },
    (error) => {
      reportError(error, contactsPath);
    }
  );

  return () => {
    unsubPasses();
    unsubContacts();
  };
}

export async function updatePassCheckIn(passId: string, checkedIn: boolean): Promise<void> {
  const normalized = normalizePassId(passId);
  const path = `passes/${normalized}`;
  try {
    await updateDoc(doc(db, 'passes', normalized), {
      checkedIn,
      checkedInAt: checkedIn ? serverTimestamp() : null,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markPassesSyncedToGoogle(passIds: string[]): Promise<void> {
  if (passIds.length === 0) return;
  const path = 'passes';
  try {
    // Firestore batch supports up to 500 writes
    const chunkSize = 400;
    for (let i = 0; i < passIds.length; i += chunkSize) {
      const chunk = passIds.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const id of chunk) {
        const normalized = normalizePassId(id);
        batch.update(doc(db, 'passes', normalized), {
          syncedToGoogle: true,
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGuestPass(passId: string): Promise<void> {
  const normalized = normalizePassId(passId);
  const path = `passes/${normalized}`;
  try {
    await Promise.all([
      deleteDoc(doc(db, 'passes', normalized)),
      deleteDoc(doc(db, 'pass_contacts', normalized)),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- High-Resolution Downloadable VIP QR Invitation Card (PNG) ---

export async function downloadPassCardPng(
  pass: Pick<
    GuestPass,
    | 'passId'
    | 'guestName'
    | 'familyName'
    | 'memberCount'
    | 'kidsCount'
    | 'empCode'
    | 'department'
    | 'memberNames'
    | 'kidNames'
  >,
  partyConfig: PartyConfig
): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 1360;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Deep obsidian background
  ctx.fillStyle = '#0B0C10';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer champagne gold hairline border
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 36, canvas.width - 72, canvas.height - 72);

  // Inner refined frame
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.2)';
  ctx.lineWidth = 1;
  ctx.strokeRect(50, 50, canvas.width - 100, canvas.height - 100);

  // Official JK Cement logo crest plate at top of pass
  try {
    const logoImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = JK_CEMENT_LOGO;
    });
    const logoPlateW = 240;
    const logoPlateH = 74;
    const logoPlateX = (canvas.width - logoPlateW) / 2;
    const logoPlateY = 66;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(logoPlateX, logoPlateY, logoPlateW, logoPlateH);
    const ratio = Math.min((logoPlateW - 24) / logoImg.width, (logoPlateH - 16) / logoImg.height);
    const drawW = logoImg.width * ratio;
    const drawH = logoImg.height * ratio;
    ctx.drawImage(
      logoImg,
      logoPlateX + (logoPlateW - drawW) / 2,
      logoPlateY + (logoPlateH - drawH) / 2,
      drawW,
      drawH
    );
  } catch {
    // Fallback cleanly to typography if logo image cannot load into canvas
  }

  // Header kicker
  ctx.fillStyle = '#D4AF37';
  ctx.font = '600 21px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('JK CEMENT UJJAIN FAMILY · OFFICIAL ENTRY PASS', canvas.width / 2, 174);

  // Event title
  ctx.fillStyle = '#F4F1EA';
  ctx.font = '700 48px Georgia, serif';
  ctx.fillText(partyConfig.eventTitle.slice(0, 34), canvas.width / 2, 232);

  // Hairline divider
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.35)';
  ctx.beginPath();
  ctx.moveTo(160, 264);
  ctx.lineTo(canvas.width - 160, 264);
  ctx.stroke();

  // Guest Name focal anchor
  ctx.fillStyle = '#A09B90';
  ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('REGISTERED GUEST', canvas.width / 2, 310);

  ctx.fillStyle = '#D4AF37';
  ctx.font = '700 50px Georgia, serif';
  ctx.fillText(pass.guestName.slice(0, 28), canvas.width / 2, 370);

  // Emp Code & Dept + Member Counts
  const empLine = [
    pass.empCode ? `Emp Code: ${pass.empCode}` : '',
    pass.department ? `Dept: ${pass.department}` : '',
  ]
    .filter(Boolean)
    .join('  ·  ');

  const kids = pass.kidsCount ?? 0;
  const countLine = `${pass.memberCount} ${pass.memberCount === 1 ? 'Adult' : 'Adults'}${
    kids > 0 ? `  ·  ${kids} ${kids === 1 ? 'Kid' : 'Kids'}` : ''
  }`;

  ctx.fillStyle = '#F4F1EA';
  ctx.font = '500 25px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(empLine ? `${empLine}  ·  ${countLine}` : countLine, canvas.width / 2, 418);

  // Member & Kid names summary line
  const allNames = [...(pass.memberNames ?? []), ...(pass.kidNames ?? [])].filter(Boolean);
  if (allNames.length > 0) {
    ctx.fillStyle = '#A09B90';
    ctx.font = '400 21px "Plus Jakarta Sans", sans-serif';
    const namesText = `Accompanying: ${allNames.join(', ')}`;
    ctx.fillText(
      namesText.length > 68 ? `${namesText.slice(0, 65)}...` : namesText,
      canvas.width / 2,
      458
    );
  }

  // Crisp QR code container
  const qrPayload = encodeQRPayload(pass);
  const qrDataUrl = await QRCode.toDataURL(qrPayload, {
    width: 420,
    margin: 2,
    color: {
      dark: '#0B0C10',
      light: '#FFFFFF',
    },
    errorCorrectionLevel: 'M',
  });

  const qrImg = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = qrDataUrl;
  });

  const qrBoxSize = 440;
  const qrX = (canvas.width - qrBoxSize) / 2;
  const qrY = 505;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(qrX, qrY, qrBoxSize, qrBoxSize);
  ctx.drawImage(qrImg, qrX + 10, qrY + 10, qrBoxSize - 20, qrBoxSize - 20);

  // Pass ID in monospace
  ctx.fillStyle = '#D4AF37';
  ctx.font = '600 32px monospace';
  ctx.fillText(pass.passId, canvas.width / 2, 1005);

  // Event logistics footer
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.moveTo(120, 1050);
  ctx.lineTo(canvas.width - 120, 1050);
  ctx.stroke();

  ctx.fillStyle = '#F4F1EA';
  ctx.font = '600 24px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`${partyConfig.eventDate}  ·  ${partyConfig.eventTime}`, canvas.width / 2, 1104);

  ctx.fillStyle = '#A09B90';
  ctx.font = '400 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(partyConfig.venueName, canvas.width / 2, 1146);

  ctx.fillStyle = '#807B72';
  ctx.font = '400 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Present this QR pass at the gate for instant entry confirmation.', canvas.width / 2, 1220);

  const link = document.createElement('a');
  link.download = `NewYear2027-Pass-${pass.passId}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
