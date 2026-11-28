import { NextRequest, NextResponse } from 'next/server';
import {
  getFeaturedArtists,
  getGenreTracks,
  getGlobalTopTracks,
  getRussiaTopTracks,
  listUploadedTracks,
  resolveOfficialFullTrack,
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
        { headers: { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1800' } }
      );
    }

    const limit = Math.min(Number(sp.get('limit')) || 16, 40);
    const [russiaTop, globalTop, artists, uploaded] = await Promise.all([
      getRussiaTopTracks(limit),
      getGlobalTopTracks(limit),
      getFeaturedArtists(),
      listUploadedTracks(12),
    ]);

    // Non-blocking background cache warm for top chart tracks so first tap plays instantaneously
    const toWarm = [...russiaTop.slice(0, 4), ...globalTop.slice(0, 2)].filter(
      (t) => !t.youtubeId && !t.directAudioUrl
    );
    if (toWarm.length > 0) {
      void Promise.allSettled(
        toWarm.map((t) =>
          resolveOfficialFullTrack({
            trackId: t.id,
            artist: t.artist,
            title: t.title,
            duration: t.duration,
            isrc: t.isrc,
          })
        )
      );
    }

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
      { tracks: [], russiaTop: [], globalTop: [], artists: [], radio: CURATED_RADIO_TRACKS, uploaded: [], error: 'catalog_unavailable' },
      { status: 502 }
    );
  }
}
