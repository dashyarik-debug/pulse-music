import { db } from '@/db';
import { sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!process.env.DATABASE_URL) return Response.json({ ok: false }, { status: 503, headers });
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    const cause = error instanceof Error ? error.cause ?? error : null;
    const code = cause && typeof cause === 'object' && 'code' in cause ? String(cause.code) : '';
    console.warn('Database unavailable', /^[A-Z0-9_]{3,48}$/.test(code) ? code : 'connection');
    return Response.json({ ok: false }, { status: 503, headers });
  }
}
