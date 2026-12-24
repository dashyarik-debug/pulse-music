import { openRotation } from '@/lib/audius';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const artist = params.get('artist')?.trim() || '';
  const id = params.get('id') || '';
  if (artist.length > 200 || (id && (!/^au_[a-z0-9]{2,20}$/i.test(id) || artist)))
    return new Response(null, { status: 400 });
  try {
    return Response.json(await openRotation(artist, id.slice(3)), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch {
    return Response.json(
      { tracks: [], streams: {} },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
