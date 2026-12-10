import type { Timestamp } from 'firebase/firestore';

export type FoodPreference = 'Veg' | 'Non-Veg' | 'Both' | 'Jain';
export type GuestSource = 'web_form' | 'google_form' | 'host_manual';
export type AppTab = 'invitation' | 'rsvp' | 'scanner' | 'host';

export const HOST_ADMIN_EMAIL = 'ashishpradhan0311@gmail.com';
export const JK_CEMENT_LOGO = '/assets/aistudio/image_db2d8ba6.png';
function resolvePublicAppUrl(): string {
  const rawEnv = String(import.meta.env.VITE_PUBLIC_APP_URL || '').trim();
  if (rawEnv) {
    // Handle accidentally pasted/doubled URLs by extracting the first valid http(s) origin
    const match = rawEnv.match(/https?:\/\/[^/\s?#]+/i);
    if (match) {
      try {
        const parsed = new URL(match[0]);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return parsed.origin;
        }
      } catch {
        // Fall through to runtime origin
      }
    }
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return 'https://jkcementnewyear2027.vercel.app';
}

export const PUBLIC_APP_URL = resolvePublicAppUrl();

export interface PartyConfig {
  eventTitle: string;
  hostName: string;
  eventDate: string;
  eventTime: string;
  venueName: string;
  venueAddress: string;
  dressCode: string;
  welcomeNote: string;
  googleFormUrl: string;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_PARTY_CONFIG: PartyConfig = {
  eventTitle: 'New Year 2027 Grand Celebration',
  hostName: 'JK Cement Ujjain Family',
  eventDate: 'Thursday, 31 December 2026',
  eventTime: '8:00 PM onwards till Midnight Countdown',
  venueName: 'JK Cement Ujjain Celebration Lawn',
  venueAddress: 'JK Cement Ujjain Campus · Entry via Official QR Pass',
  dressCode: 'Festive Evening / Smart Traditional',
  welcomeNote:
    'Warmest greetings to the entire JK Cement Ujjain Family! Join us with your loved ones to welcome 2027 in grand style. Complete your registration below to receive your official QR Gate Pass.',
  googleFormUrl: '',
};

export interface HostSettings {
  hostEmail?: string;
  googleFormId?: string;
  googleFormUrl?: string;
  googleFormEditUrl?: string;
  googleSheetId?: string;
  googleSheetUrl?: string;
  googleSheetTabName?: string;
  updatedAt?: Timestamp | null;
}

export interface CheckInLogEntry {
  count: number;
  totalAfter: number;
  at: string;
  action: 'enter' | 'set' | 'reset';
}

export interface GuestPass {
  passId: string;
  guestName: string;
  familyName: string;
  memberCount: number;
  kidsCount?: number;
  empCode?: string;
  department?: string;
  memberNames?: string[];
  kidNames?: string[];
  foodPreference: FoodPreference;
  checkedIn: boolean;
  checkedInAt?: Timestamp | string | null;
  checkedInCount?: number;
  checkInLogs?: CheckInLogEntry[];
  syncedToGoogle: boolean;
  source: GuestSource;
  createdAt?: Timestamp | string | null;
}

export function getTotalRegistered(pass: Pick<GuestPass, 'memberCount' | 'kidsCount'>): number {
  return Math.max(1, (pass.memberCount || 1) + (pass.kidsCount ?? 0));
}

export function getCheckedInCount(
  pass: Pick<GuestPass, 'memberCount' | 'kidsCount' | 'checkedIn' | 'checkedInCount'>
): number {
  const total = getTotalRegistered(pass);
  if (typeof pass.checkedInCount === 'number' && Number.isFinite(pass.checkedInCount)) {
    return Math.max(0, Math.min(total, Math.round(pass.checkedInCount)));
  }
  return pass.checkedIn ? total : 0;
}

export interface PassContact {
  passId: string;
  phone: string;
  note: string;
  createdAt?: Timestamp | string | null;
}

export interface GuestRecord extends GuestPass {
  phone?: string;
  note?: string;
}

export interface DecodedQRPayload {
  passId: string;
  familyName?: string;
  guestName?: string;
  memberCount?: number;
}
