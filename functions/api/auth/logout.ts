import { SESSION_COOKIE, clearCookieHeader, isSecureRequest } from '../../../client/src/lib/cloud/session';
import { json } from '../../lib/env';

export const onRequestPost: PagesFunction = async ({ request }) => {
  return json({ ok: true }, 200, {
    'Set-Cookie': clearCookieHeader(SESSION_COOKIE, isSecureRequest(request)),
  });
};

export const onRequestGet = onRequestPost;
