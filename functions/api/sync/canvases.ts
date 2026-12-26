import { json, requirePro, type CloudEnv } from '../../lib/env';

interface CanvasRow {
  id: string;
  title: string;
  data_json: string;
  updated_at: string;
  deleted_at: string | null;
}

export const onRequestGet: PagesFunction<CloudEnv> = async ({ request, env }) => {
  const gate = await requirePro(request, env);
  if (!gate.ok) return gate.response;
  const rows = await env.DB!.prepare(
    'SELECT id, title, data_json, updated_at, deleted_at FROM canvases WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC',
  ).bind(gate.user.id).all<CanvasRow>();
  return json({
    canvases: (rows.results || []).map((r) => ({
      id: r.id,
      title: r.title,
      data: safeParse(r.data_json),
      updatedAt: r.updated_at,
    })),
  });
};

export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  const gate = await requirePro(request, env);
  if (!gate.ok) return gate.response;
  let body: { id?: string; title?: string; data?: unknown; updatedAt?: string };
  try { body = await request.json() as typeof body; } catch { return json({ error: 'Send a JSON body.' }, 400); }
  const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : crypto.randomUUID();
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 200) : 'Untitled';
  const updatedAt = typeof body.updatedAt === 'string' && body.updatedAt ? body.updatedAt : new Date().toISOString();
  const dataJson = JSON.stringify(body.data ?? {});
  if (dataJson.length > 1_500_000) return json({ error: 'That canvas is too large to sync.' }, 413);

  await env.DB!.prepare(
    `INSERT INTO canvases (id, user_id, title, data_json, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, NULL)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       data_json = excluded.data_json,
       updated_at = excluded.updated_at,
       deleted_at = NULL
     WHERE canvases.user_id = excluded.user_id`,
  ).bind(id, gate.user.id, title, dataJson, updatedAt).run();

  return json({ ok: true, id, title, updatedAt });
};

function safeParse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}
