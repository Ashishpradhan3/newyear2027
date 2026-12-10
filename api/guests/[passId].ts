import {
  findGuestByPassId,
  normalizePassId,
  PASS_ID_REGEX,
  toPublicPass,
} from '../../server/supabaseStore.ts';
import {
  extractQueryParam,
  sendJson,
  type VercelRequest,
  type VercelResponse,
} from '../../server/vercelHttp.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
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
    const found = await findGuestByPassId(normalized);
    if (!found) {
      sendJson(res, 404, { error: 'Pass not found.' });
      return;
    }
    sendJson(res, 200, { pass: toPublicPass(found) });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Could not verify pass.',
    });
  }
}
