import { checkDatabase } from '@artzoo/db/astra';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  let ok = false;
  try {
    await checkDatabase();
    ok = true;
  } catch {
    /* The probe never discloses database details. */
  }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
