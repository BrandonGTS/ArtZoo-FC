export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function unavailable(request: Request) {
  const pending = new URL(request.url).pathname.startsWith('/api/astra/');
  const error = pending
    ? { code: 'SERVICE_UNAVAILABLE', message: '服务暂时不可用，请稍后重试。' }
    : { code: 'NOT_FOUND', message: '接口不存在。' };
  return Response.json(
    { ok: false, error },
    { status: pending ? 503 : 404, headers: { 'Cache-Control': 'no-store' } }
  );
}
export {
  unavailable as GET,
  unavailable as POST,
  unavailable as PUT,
  unavailable as PATCH,
  unavailable as DELETE
};
