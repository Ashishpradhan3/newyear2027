import { verifyRequestAdmin } from '../../../../server/adminSession.ts';
import {
  deleteGuestByPassId,
  normalizePassId,
  PASS_ID_REGEX,
} from '../../../../server/supabaseStore.ts';
import {
  extractQueryParam,
  sendJson,
  type VercelRequest,
  type VercelResponse,
} from '../../../../server/vercelHttp.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'DELETE') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const verified = verifyRequestAdmin(req.headers);
  if (!verified) {
    sendJson(res, 401, { error: 'Admin sign-in required.' });
    return;
  }

  const rawPassId =
    extractQueryParam(req, 'passId') ||
    ((req.url || '').split('?')[0].split('/').filter(Boolean).pop() ?? '');
  const normalized = normalizePassId(rawPassId);

  if (!PASS_ID_REGEX.test(normalized)) {
    sendJson(res, 400, { error: 'Invalid Pass ID.' });
    return;
  }

  try {
    const deleted = await deleteGuestByPassId(normalized);
    if (!deleted) {
      sendJson(res, 404, { error: 'Guest pass not found.' });
      return;
    }
    sendJson(res, 200, { ok: true });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Could not delete guest record.',
    });
  }
}
