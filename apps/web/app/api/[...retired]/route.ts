export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function unavailable() {
  return Response.json(
    { ok: false, error: { code: 'NOT_FOUND', message: '接口不存在。' } },
    { status: 404, headers: { 'Cache-Control': 'no-store' } }
  );
}
export {
  unavailable as GET,
  unavailable as POST,
  unavailable as PUT,
  unavailable as PATCH,
  unavailable as DELETE
};
