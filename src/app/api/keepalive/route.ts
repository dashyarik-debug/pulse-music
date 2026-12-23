import { renderBase } from '@/lib/audio-extractor';
export const dynamic = 'force-dynamic';
export const maxDuration = 75;
export async function GET() {
  const base = renderBase();
  const headers = { 'Cache-Control': 'no-store' };
  if (!base) return Response.json({ configured: false }, { headers });
  const res = await fetch(base + '/health', { cache: 'no-store', signal: AbortSignal.timeout(65000) }).catch(
    () => null
  );
  return Response.json({ configured: true, ready: !!res?.ok }, { headers, status: res?.ok ? 200 : 503 });
}
