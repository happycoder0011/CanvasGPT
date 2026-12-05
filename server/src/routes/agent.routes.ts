import { Router, Request, Response } from 'express';
import { handleAgent, type ProxyEnv } from '../../../client/src/lib/providers/proxy.js';

/**
 * /api/agent/{chat,models,status}: local-dev twin of functions/api/agent/*.
 * Both call the same core (client/src/lib/providers/proxy.ts).
 */
const router = Router();
const headers = (req: Request) => ({ get: (n: string) => req.header(n) ?? null });
const send = (res: Response, out: { status: number; body: unknown }) => { res.setHeader('Cache-Control', 'no-store'); res.status(out.status).json(out.body); };

router.post('/chat', async (req: Request, res: Response) => {
  send(res, await handleAgent({ action: 'chat', headers: headers(req), body: req.body ?? null, env: process.env as ProxyEnv }));
});
router.post('/models', async (req: Request, res: Response) => {
  send(res, await handleAgent({ action: 'models', headers: headers(req), body: req.body ?? null, env: process.env as ProxyEnv }));
});
router.get('/status', async (req: Request, res: Response) => {
  send(res, await handleAgent({ action: 'status', headers: headers(req), env: process.env as ProxyEnv }));
});

export default router;
