import { openRotation } from '@/lib/audius';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    return Response.json(await openRotation(), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return Response.json(
      { tracks: [], streams: {} },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
