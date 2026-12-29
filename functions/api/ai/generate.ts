/**
 * Locked down: the canvas client uses POST /api/ai/stream only.
 * Kept as a stub so old clients get a clear error instead of an ungated shared-key path.
 */
export const onRequestPost: PagesFunction = async () => {
  return Response.json(
    {
      error: 'This endpoint is disabled. Use POST /api/ai/stream.',
      code: 'gone',
    },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
};
