import { NextRequest, NextResponse } from 'next/server';
import {
  getFeaturedArtists,
  getGenreTracks,
  getGlobalTopTracks,
  getRussiaTopTracks,
  listUploadedTracks,
  within,
} from '@/lib/catalog';
import { CURATED_RADIO_TRACKS } from '@/lib/radio';

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const genreIdParam = sp.get('genreId');
    if (genreIdParam) {
      const tracks = await getGenreTracks(Number(genreIdParam) || 0, Math.min(Number(sp.get('limit')) || 35, 60));
      return NextResponse.json(
        { tracks },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const limit = Math.min(Number(sp.get('limit')) || 16, 40);
    const [russiaTop, globalTop, artists, uploaded] = await Promise.all([
      within(getRussiaTopTracks(limit), 4000, []),
      within(getGlobalTopTracks(limit), 4000, []),
      within(getFeaturedArtists(), 3500, []),
      within(listUploadedTracks(12), 1800, []),
    ]);

    return NextResponse.json(
      {
        tracks: russiaTop.length ? russiaTop : globalTop,
        russiaTop,
        globalTop,
        artists,
        radio: CURATED_RADIO_TRACKS,
        uploaded,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      {
        tracks: [],
        russiaTop: [],
        globalTop: [],
        artists: [],
        radio: CURATED_RADIO_TRACKS,
        uploaded: [],
        error: 'catalog_unavailable',
      },
      { status: 502 }
    );
  }
}
