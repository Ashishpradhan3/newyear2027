import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import {
  authenticateAdminLogin,
  canAttemptAdminAuth,
  canRegisterGuest,
  claimFirstRunAdmin,
  getAdminAuthStatus,
  getBearerTokenFromHeaders,
  recordGuestRegistration,
  revokeAdminToken,
  verifyRequestAdmin,
} from './server/adminSession.ts';
import {
  createGuestRecord,
  deleteGuestByPassId,
  findGuestByPassId,
  listAllGuests,
  normalizePassId,
  PASS_ID_REGEX,
  toPublicPass,
  updateGuestCheckIn,
  type CheckInUpdateInput,
} from './server/supabaseStore.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function requireAdminAuth(req: Request, res: Response): { adminId: string; jti: string } | null {
  const verified = verifyRequestAdmin(req.headers);
  if (!verified) {
    res.status(401).json({ error: 'Admin sign-in required.' });
    return null;
  }
  return verified;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  // --- Admin ID & Password Auth Routes ---

  app.get('/api/admin/status', async (_req: Request, res: Response) => {
    try {
      const status = await getAdminAuthStatus();
      res.json(status);
    } catch {
      res.status(500).json({ error: 'Could not check admin login status.' });
    }
  });

  app.post('/api/admin/setup', async (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!canAttemptAdminAuth(ip)) {
      res.status(429).json({
        error: 'Too many attempts. Please try again in 15 minutes.',
      });
      return;
    }

    const adminId = typeof req.body?.adminId === 'string' ? req.body.adminId.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    try {
      const outcome = await claimFirstRunAdmin(adminId, password);
      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      res.status(201).json({ token: outcome.token, adminId: outcome.adminId });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not configure admin credentials.',
      });
    }
  });

  app.post('/api/admin/login', async (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!canAttemptAdminAuth(ip)) {
      res.status(429).json({
        error: 'Too many failed sign-in attempts. Please try again in 15 minutes.',
      });
      return;
    }

    const adminId = typeof req.body?.adminId === 'string' ? req.body.adminId.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    try {
      const outcome = await authenticateAdminLogin(adminId, password, ip);
      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      res.json({ token: outcome.token, adminId: outcome.adminId });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Sign-in failed. Please try again.',
      });
    }
  });

  app.get('/api/admin/verify', (req: Request, res: Response) => {
    const verified = requireAdminAuth(req, res);
    if (!verified) return;
    res.json({ authenticated: true, adminId: verified.adminId });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const token = getBearerTokenFromHeaders(req.headers);
    if (token) {
      revokeAdminToken(token);
    }
    res.json({ ok: true });
  });

  // --- Guest Registration & Public Pass Verification API (Supabase-backed) ---

  app.post('/api/guests', async (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!canRegisterGuest(ip)) {
      res.status(429).json({ error: 'Too many registrations. Please wait a few minutes.' });
      return;
    }
    recordGuestRegistration(ip);

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    try {
      const created = await createGuestRecord(body);
      res.status(201).json({ pass: toPublicPass(created) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Registration failed.';
      const status = message.endsWith('required.') ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/guests/:passId', async (req: Request, res: Response) => {
    const normalized = normalizePassId(String(req.params.passId || ''));
    if (!PASS_ID_REGEX.test(normalized)) {
      res.status(400).json({ error: 'Invalid Pass ID.' });
      return;
    }
    try {
      const found = await findGuestByPassId(normalized);
      if (!found) {
        res.status(404).json({ error: 'Pass not found.' });
        return;
      }
      res.json({ pass: toPublicPass(found) });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not verify pass.',
      });
    }
  });

  // --- Protected Admin Guest Data Routes (Supabase-backed) ---

  app.get('/api/admin/guests', async (req: Request, res: Response) => {
    const verified = requireAdminAuth(req, res);
    if (!verified) return;
    try {
      const guests = await listAllGuests();
      res.json({ guests });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not load guest list.',
      });
    }
  });

  app.patch('/api/admin/guests/:passId/checkin', async (req: Request, res: Response) => {
    const verified = requireAdminAuth(req, res);
    if (!verified) return;

    const normalized = normalizePassId(String(req.params.passId || ''));
    if (!PASS_ID_REGEX.test(normalized)) {
      res.status(400).json({ error: 'Invalid Pass ID.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    let updateInput: CheckInUpdateInput;

    if (body.addCount !== undefined) {
      const num = Number(body.addCount);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 1 || num > 50) {
        res.status(400).json({ error: 'Please enter a valid number of guests (1–50).' });
        return;
      }
      updateInput = { addCount: num };
    } else if (body.checkedInCount !== undefined) {
      const num = Number(body.checkedInCount);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > 50) {
        res.status(400).json({ error: 'Invalid checked-in guest count.' });
        return;
      }
      updateInput = { checkedInCount: num };
    } else {
      updateInput = { checkedIn: Boolean(body.checkedIn) };
    }

    try {
      const updated = await updateGuestCheckIn(normalized, updateInput);
      if (!updated) {
        res.status(404).json({ error: 'Guest pass not found.' });
        return;
      }
      res.json({ guest: updated });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update check-in status.';
      const isValidation =
        message.startsWith('Please enter at least 1') ||
        message.includes('already checked in');
      res.status(isValidation ? 400 : 500).json({ error: message });
    }
  });

  app.delete('/api/admin/guests/:passId', async (req: Request, res: Response) => {
    const verified = requireAdminAuth(req, res);
    if (!verified) return;

    const normalized = normalizePassId(String(req.params.passId || ''));
    if (!PASS_ID_REGEX.test(normalized)) {
      res.status(400).json({ error: 'Invalid Pass ID.' });
      return;
    }

    try {
      const deleted = await deleteGuestByPassId(normalized);
      if (!deleted) {
        res.status(404).json({ error: 'Guest pass not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not delete guest record.',
      });
    }
  });

  // --- Vite Middleware (Dev) or Static Assets (Prod) ---
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
