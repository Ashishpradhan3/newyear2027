import {
  canRegisterGuest,
  getClientIpFromRequest,
  recordGuestRegistration,
} from '../../server/adminSession.ts';
import { createGuestRecord, toPublicPass } from '../../server/supabaseStore.ts';
import {
  readJsonBody,
  sendJson,
  type VercelRequest,
  type VercelResponse,
} from '../../server/vercelHttp.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const ip = getClientIpFromRequest(req);
  if (!canRegisterGuest(ip)) {
    sendJson(res, 429, { error: 'Too many registrations. Please wait a few minutes.' });
    return;
  }
  recordGuestRegistration(ip);

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: 'Invalid request body.' });
    return;
  }

  try {
    const created = await createGuestRecord(body);
    sendJson(res, 201, { pass: toPublicPass(created) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Registration failed.';
    const status = message.endsWith('required.') ? 400 : 500;
    sendJson(res, status, { error: message });
  }
}
