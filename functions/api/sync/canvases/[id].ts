import { isValidCanvasId, MAX_CANVAS_JSON_BYTES } from '../../../../client/src/lib/cloud/limits';
import { json, requirePro, type CloudEnv } from '../../../lib/env';
import { assertWithinCaps, jsonByteLength } from '../../../lib/syncLimits';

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
  if (!isValidCanvasId(id)) return json({ error: 'Invalid canvas id.', code: 'invalid_id' }, 400);
  const row = await env.DB!.prepare(
    'SELECT id, user_id, title, data_json, updated_at, deleted_at FROM canvases WHERE user_id = ? AND id = ?',
  ).bind(gate.user.id, id).first<CanvasRow>();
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
  if (!isValidCanvasId(id)) return json({ error: 'Invalid canvas id.', code: 'invalid_id' }, 400);
  let body: { title?: string; data?: unknown; updatedAt?: string };
  try { body = await request.json() as typeof body; } catch { return json({ error: 'Send a JSON body.' }, 400); }
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 200) : 'Untitled';
  const updatedAt = typeof body.updatedAt === 'string' && body.updatedAt ? body.updatedAt : new Date().toISOString();
  const dataJson = JSON.stringify(body.data ?? {});
  const nextBytes = jsonByteLength(dataJson);
  if (nextBytes > MAX_CANVAS_JSON_BYTES) return json({ error: 'That canvas is too large to sync.', code: 'canvas_too_large' }, 413);

  // Account-scoped PK: never look up by global id alone (that caused "Canvas not found"
  // when a second account synced the same local id).
  const existing = await env.DB!.prepare(
    'SELECT id, data_json, deleted_at FROM canvases WHERE user_id = ? AND id = ?',
  ).bind(gate.user.id, id).first<{ id: string; data_json: string; deleted_at: string | null }>();

  const isNew = !existing || !!existing.deleted_at;
  const previousBytes = existing && !existing.deleted_at ? jsonByteLength(existing.data_json) : 0;
  const capped = await assertWithinCaps(env, gate.user.id, { previousBytes, nextBytes, isNew });
  if (capped) return capped;

  await env.DB!.prepare(
    `INSERT INTO canvases (id, user_id, title, data_json, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, NULL)
     ON CONFLICT(user_id, id) DO UPDATE SET
       title = excluded.title,
       data_json = excluded.data_json,
       updated_at = excluded.updated_at,
       deleted_at = NULL`,
  ).bind(id, gate.user.id, title, dataJson, updatedAt).run();

  return json({ ok: true, id, title, updatedAt });
};

export const onRequestDelete: PagesFunction<CloudEnv> = async ({ request, env, params }) => {
  const gate = await requirePro(request, env);
  if (!gate.ok) return gate.response;
  const id = String(params.id || '');
  if (!isValidCanvasId(id)) return json({ error: 'Invalid canvas id.', code: 'invalid_id' }, 400);
  const now = new Date().toISOString();
  // Soft-delete and clear payload so deleted canvases cannot grow storage without bound.
  await env.DB!.prepare(
    `UPDATE canvases
     SET deleted_at = ?, updated_at = ?, data_json = '{}'
     WHERE user_id = ? AND id = ? AND deleted_at IS NULL`,
  ).bind(now, now, gate.user.id, id).run();
  return json({ ok: true, id });
};

function safeParse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}
