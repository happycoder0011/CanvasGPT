import { json, requirePro, type CloudEnv } from '../../../lib/env';

interface CanvasRow {
  id: string;
  user_id: string;
  title: string;
  data_json: string;
  updated_at: string;
  deleted_at: string | null;
}

export const onRequestGet: PagesFunction<CloudEnv> = async ({ request, env, params }) => {
  const gate = await requirePro(request, env);
  if (!gate.ok) return gate.response;
  const id = String(params.id || '');
  const row = await env.DB!.prepare(
    'SELECT id, user_id, title, data_json, updated_at, deleted_at FROM canvases WHERE id = ? AND user_id = ?',
  ).bind(id, gate.user.id).first<CanvasRow>();
  if (!row || row.deleted_at) return json({ error: 'Canvas not found.' }, 404);
  return json({
    id: row.id,
    title: row.title,
    data: safeParse(row.data_json),
    updatedAt: row.updated_at,
  });
};

export const onRequestPut: PagesFunction<CloudEnv> = async ({ request, env, params }) => {
  const gate = await requirePro(request, env);
  if (!gate.ok) return gate.response;
  const id = String(params.id || '');
  if (!id) return json({ error: 'Missing canvas id.' }, 400);
  let body: { title?: string; data?: unknown; updatedAt?: string };
  try { body = await request.json() as typeof body; } catch { return json({ error: 'Send a JSON body.' }, 400); }
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 200) : 'Untitled';
  const updatedAt = typeof body.updatedAt === 'string' && body.updatedAt ? body.updatedAt : new Date().toISOString();
  const dataJson = JSON.stringify(body.data ?? {});
  if (dataJson.length > 1_500_000) return json({ error: 'That canvas is too large to sync.' }, 413);

  const existing = await env.DB!.prepare('SELECT id, user_id FROM canvases WHERE id = ?').bind(id).first<{ id: string; user_id: string }>();
  if (existing && existing.user_id !== gate.user.id) return json({ error: 'Canvas not found.' }, 404);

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

export const onRequestDelete: PagesFunction<CloudEnv> = async ({ request, env, params }) => {
  const gate = await requirePro(request, env);
  if (!gate.ok) return gate.response;
  const id = String(params.id || '');
  const now = new Date().toISOString();
  await env.DB!.prepare(
    'UPDATE canvases SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
  ).bind(now, now, id, gate.user.id).run();
  return json({ ok: true, id });
};

function safeParse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}
