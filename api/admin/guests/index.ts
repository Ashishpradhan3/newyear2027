import { verifyRequestAdmin } from '../../../server/adminSession.ts';
import { listAllGuests } from '../../../server/supabaseStore.ts';
import { sendJson, type VercelRequest, type VercelResponse } from '../../../server/vercelHttp.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const verified = verifyRequestAdmin(req.headers);
  if (!verified) {
    sendJson(res, 401, { error: 'Admin sign-in required.' });
    return;
  }

  try {
    const guests = await listAllGuests();
    sendJson(res, 200, { guests });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Could not load guest list.',
    });
  }
}
