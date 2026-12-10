import {
  authenticateAdminLogin,
  canAttemptAdminAuth,
  claimFirstRunAdmin,
  getAdminAuthStatus,
  getBearerTokenFromHeaders,
  getClientIpFromRequest,
  revokeAdminToken,
  verifyRequestAdmin,
} from '../../server/adminSession.ts';
import {
  extractQueryParam,
  readJsonBody,
  sendJson,
  type VercelRequest,
  type VercelResponse,
} from '../../server/vercelHttp.ts';

function resolveAction(req: VercelRequest): string {
  const fromQuery = extractQueryParam(req, 'action');
  if (fromQuery) return fromQuery.toLowerCase();
  const urlPath = (req.url || '').split('?')[0];
  const match = urlPath.match(/\/api\/admin\/([a-z]+)\/?$/i);
  return match ? match[1].toLowerCase() : '';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const action = resolveAction(req);
  const method = (req.method || 'GET').toUpperCase();

  if (action === 'status' && method === 'GET') {
    try {
      const status = await getAdminAuthStatus();
      sendJson(res, 200, status);
    } catch {
      sendJson(res, 500, { error: 'Could not check admin login status.' });
    }
    return;
  }

  if (action === 'setup' && method === 'POST') {
    const ip = getClientIpFromRequest(req);
    if (!canAttemptAdminAuth(ip)) {
      sendJson(res, 429, { error: 'Too many attempts. Please try again in 15 minutes.' });
      return;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { error: 'Invalid request body.' });
      return;
    }

    const adminId = typeof body.adminId === 'string' ? body.adminId.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    try {
      const outcome = await claimFirstRunAdmin(adminId, password);
      if (!outcome.ok) {
        sendJson(res, outcome.status, { error: outcome.error });
        return;
      }
      sendJson(res, 201, { token: outcome.token, adminId: outcome.adminId });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Could not configure admin credentials.',
      });
    }
    return;
  }

  if (action === 'login' && method === 'POST') {
    const ip = getClientIpFromRequest(req);
    if (!canAttemptAdminAuth(ip)) {
      sendJson(res, 429, {
        error: 'Too many failed sign-in attempts. Please try again in 15 minutes.',
      });
      return;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { error: 'Invalid request body.' });
      return;
    }

    const adminId = typeof body.adminId === 'string' ? body.adminId.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    try {
      const outcome = await authenticateAdminLogin(adminId, password, ip);
      if (!outcome.ok) {
        sendJson(res, outcome.status, { error: outcome.error });
        return;
      }
      sendJson(res, 200, { token: outcome.token, adminId: outcome.adminId });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Sign-in failed. Please try again.',
      });
    }
    return;
  }

  if (action === 'verify' && method === 'GET') {
    const verified = verifyRequestAdmin(req.headers);
    if (!verified) {
      sendJson(res, 401, { authenticated: false });
      return;
    }
    sendJson(res, 200, { authenticated: true, adminId: verified.adminId });
    return;
  }

  if (action === 'logout' && method === 'POST') {
    const token = getBearerTokenFromHeaders(req.headers);
    if (token) {
      revokeAdminToken(token);
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
}
