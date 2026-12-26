import { turnstilePublic, type TurnstileEnv } from '../lib/turnstile';

export const onRequestGet: PagesFunction<TurnstileEnv & { ANTHROPIC_API_KEY?: string }> = async ({ env }) => {
  return Response.json({
    status: 'ok',
    timestamp: Date.now(),
    ...turnstilePublic(env),
  });
};
