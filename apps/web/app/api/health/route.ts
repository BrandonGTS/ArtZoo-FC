export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Readiness requires a successful probe of the independent Astra database.
export async function GET() {
  return Response.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}
