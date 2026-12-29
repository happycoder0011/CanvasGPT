import { json, loadUser, readSession, statusPayload, userIsPro, type CloudEnv } from '../../lib/env';

export const onRequestGet: PagesFunction<CloudEnv> = async ({ request, env }) => {
  const session = await readSession(request, env);
  const user = session ? await loadUser(env, session.uid) : null;
  const status = statusPayload(env, user);
  if (!status.configured) {
    return json({ ...status, user: null });
  }
  if (!session || !user) return json({ ...status, user: null });
  return json({
    ...status,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatar_url,
      isPro: userIsPro(user, env),
      earlyAccessUntil: user.early_access_until || null,
      dodoCustomerId: user.dodo_customer_id || null,
    },
  });
};
