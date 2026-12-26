import { json, loadUser, readSession, statusPayload, userIsPro, type CloudEnv } from '../../lib/env';

export const onRequestGet: PagesFunction<CloudEnv> = async ({ request, env }) => {
  const status = statusPayload(env);
  if (!status.configured) {
    return json({ ...status, user: null });
  }
  const session = await readSession(request, env);
  if (!session) return json({ ...status, user: null });
  const user = await loadUser(env, session.uid);
  if (!user) return json({ ...status, user: null });
  return json({
    ...status,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatar_url,
      isPro: userIsPro(user, env),
    },
  });
};
