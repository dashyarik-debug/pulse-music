import { NextRequest } from 'next/server';
import { GET as resolve } from '../resolve/route';

export const dynamic = 'force-dynamic';

// Keep older installed clients working while their cached bundles are being replaced.
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  url.searchParams.set('id', url.searchParams.get('trackId') ?? '');
  const response = await resolve(new NextRequest(url));
  const result = await response.json();
  return Response.json({ ...result, videoIds: result.youtubeCandidates }, { status: response.status });
}
