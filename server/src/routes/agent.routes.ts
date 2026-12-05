import { Router, Request, Response } from 'express';

/** POST /api/agent/chat — local-dev twin of functions/api/agent/chat.ts. */
const router = Router();
const XAI_URL = 'https://api.x.ai/v1/chat/completions';
const MODEL_RE = /^[\w.:-]{1,64}$/;

router.post('/chat', async (req: Request, res: Response) => {
  const key = (req.header('X-API-Key') || process.env.XAI_API_KEY || '').trim();
  if (!key) { res.status(401).json({ error: 'No xAI API key. Add one in Settings → Map agent.' }); return; }
  const body = req.body ?? {};
  if (typeof body.model !== 'string' || !MODEL_RE.test(body.model)) { res.status(400).json({ error: 'Invalid model' }); return; }
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 200) { res.status(400).json({ error: 'Invalid messages' }); return; }
  if (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length > 64)) { res.status(400).json({ error: 'Invalid tools' }); return; }
  try {
    const upstream = await fetch(XAI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: body.model, messages: body.messages, tools: body.tools,
        tool_choice: body.tools ? body.tool_choice ?? 'auto' : undefined,
        temperature: typeof body.temperature === 'number' ? body.temperature : 0.2, stream: false,
      }),
    });
    res.status(upstream.status).type('application/json').send(await upstream.text());
  } catch {
    res.status(502).json({ error: 'Could not reach api.x.ai' });
  }
});

export default router;
