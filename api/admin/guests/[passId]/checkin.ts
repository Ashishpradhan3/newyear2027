import { verifyRequestAdmin } from '../../../../server/adminSession.ts';
import {
  normalizePassId,
  PASS_ID_REGEX,
  updateGuestCheckIn,
  type CheckInUpdateInput,
} from '../../../../server/supabaseStore.ts';
import {
  extractQueryParam,
  readJsonBody,
  sendJson,
  type VercelRequest,
  type VercelResponse,
} from '../../../../server/vercelHttp.ts';

function parseCheckInUpdate(body: Record<string, unknown>): {
  input?: CheckInUpdateInput;
  error?: string;
} {
  if (body.addCount !== undefined) {
    const num = Number(body.addCount);
    if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 50) {
      return { error: 'Please enter a valid number of guests (1–50).' };
    }
    return { input: { addCount: num } };
  }
  if (body.checkedInCount !== undefined) {
    const num = Number(body.checkedInCount);
    if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > 50) {
      return { error: 'Invalid checked-in guest count.' };
    }
    return { input: { checkedInCount: num } };
  }
  return { input: { checkedIn: Boolean(body.checkedIn) } };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'PATCH') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const verified = verifyRequestAdmin(req.headers);
  if (!verified) {
    sendJson(res, 401, { error: 'Admin sign-in required.' });
    return;
  }

  const segments = (req.url || '').split('?')[0].split('/').filter(Boolean);
  const rawPassId =
    extractQueryParam(req, 'passId') ||
    (segments.length >= 2 ? segments[segments.length - 2] : '');
  const normalized = normalizePassId(rawPassId);

  if (!PASS_ID_REGEX.test(normalized)) {
    sendJson(res, 400, { error: 'Invalid Pass ID.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: 'Invalid request body.' });
    return;
  }

  const parsed = parseCheckInUpdate(body);
  if (!parsed.input) {
    sendJson(res, 400, { error: parsed.error || 'Invalid check-in request.' });
    return;
  }

  try {
    const updated = await updateGuestCheckIn(normalized, parsed.input);
    if (!updated) {
      sendJson(res, 404, { error: 'Guest pass not found.' });
      return;
    }
    sendJson(res, 200, { guest: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not update check-in status.';
    const isValidation =
      message.startsWith('Please enter at least 1') ||
      message.includes('already checked in');
    sendJson(res, isValidation ? 400 : 500, { error: message });
  }
}
