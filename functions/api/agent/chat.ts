/**
 * POST /api/agent/chat — thin proxy to xAI's OpenAI-compatible chat completions.
 * Key: X-API-Key header from the browser (in-app settings), else env XAI_API_KEY.
 * The key is never logged or echoed back.
 */
interface Env { XAI_API_KEY?: string }

const XAI_URL = 'https://api.x.ai/v1/chat/completions';
const MODEL_RE = /^[\w.:-]{1,64}$/;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const key = request.headers.get('X-API-Key') || env.XAI_API_KEY;
  if (!key) return json({ error: 'No xAI API key. Add one in Settings → Map agent.' }, 401);
  let body: { model?: unknown; messages?: unknown; tools?: unknown; tool_choice?: unknown; temperature?: unknown };
  try { body = await request.json(); } catch { return json({ error: 'Body must be JSON' }, 400); }
  if (typeof body.model !== 'string' || !MODEL_RE.test(body.model)) return json({ error: 'Invalid model' }, 400);
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 200) return json({ error: 'Invalid messages' }, 400);
  if (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length > 64)) return json({ error: 'Invalid tools' }, 400);

  const upstream = await fetch(XAI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: body.model,
      messages: body.messages,
      tools: body.tools,
      tool_choice: body.tools ? body.tool_choice ?? 'auto' : undefined,
      temperature: typeof body.temperature === 'number' ? body.temperature : 0.2,
      stream: false,
    }),
  });
  const text = await upstream.text();
  return new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json' } });
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
