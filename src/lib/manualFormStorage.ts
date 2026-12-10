const STORAGE_KEY = 'ny27_manual_host_form_v1';

export interface ManualFormConfig {
  hostEmail: string;
  googleFormUrl: string;
  googleSheetUrl: string;
}

export function isValidEmailAddress(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 5 || trimmed.length > 120) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export function normalizeSafeHttpsUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString().slice(0, 300);
  } catch {
    return null;
  }
}

export function extractGoogleSheetIdFromUrl(url: string): string | null {
  const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,128})/);
  return match ? match[1] : null;
}

export function extractGoogleFormIdFromUrl(url: string): string | null {
  const match = url.match(/\/forms\/d\/(?!e\/)([a-zA-Z0-9_-]{10,128})/);
  return match ? match[1] : null;
}

export function readManualFormConfig(): ManualFormConfig | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ManualFormConfig>;
    const hostEmail = typeof parsed.hostEmail === 'string' ? parsed.hostEmail.trim().slice(0, 120) : '';
    const googleFormUrl =
      typeof parsed.googleFormUrl === 'string'
        ? normalizeSafeHttpsUrl(parsed.googleFormUrl) ?? ''
        : '';
    const googleSheetUrl =
      typeof parsed.googleSheetUrl === 'string'
        ? normalizeSafeHttpsUrl(parsed.googleSheetUrl) ?? ''
        : '';

    if (!hostEmail && !googleFormUrl && !googleSheetUrl) return null;
    return { hostEmail, googleFormUrl, googleSheetUrl };
  } catch {
    return null;
  }
}

export function writeManualFormConfig(config: ManualFormConfig): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        hostEmail: config.hostEmail.trim().slice(0, 120),
        googleFormUrl: config.googleFormUrl.trim().slice(0, 300),
        googleSheetUrl: config.googleSheetUrl.trim().slice(0, 300),
      })
    );
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export const REGISTRATION_FORM_TEMPLATE_TEXT = [
  'JK Cement Ujjain Family — New Year 2027 Grand Celebration (Registration Form Fields):',
  '1. Full Name (Short Answer, Required)',
  '2. Employee Code / Emp Code (Short Answer, Required)',
  '3. Department (Short Answer, Required)',
  '4. Total Adult Members Including You (Short Answer, Required)',
  '5. Accompanying Member Names (Paragraph, Optional)',
  '6. Kids Count (Short Answer, Optional)',
  '7. Kid Names (Paragraph, Optional)',
  '8. Phone / WhatsApp Number (Short Answer, Optional)',
  '9. Song Request or Message (Paragraph, Optional)',
].join('\n');
