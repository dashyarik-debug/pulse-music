import { NextRequest, NextResponse } from 'next/server';
import { filterAndRankOriginals, isCoverOrBootleg, mapDeezerTrack } from '@/lib/catalog';
import type { Track } from '@/lib/types';

export const dynamic = 'force-dynamic';

type DeezerTrack = Parameters<typeof mapDeezerTrack>[0];

/** Minimum Deezer popularity rank — filters out second-rate / unknown junk uploads. */
const MIN_RANK_SEEDED = 110_000;
const MIN_RANK_FALLBACK = 250_000;

async function dz<T>(path: string, revalidate = 600): Promise<T | null> {
  try {
    const res = await fetch(`https://api.deezer.com${path}`, {
      next: { revalidate },
      headers: { Accept: 'application/json', 'Accept-Language': 'ru,en;q=0.9' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function rawId(prefixed?: string): string | null {
  if (!prefixed) return null;
  const m = prefixed.match(/^dz_(\d+)$/);
  return m?.[1] ?? null;
}

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      artistIds?: string[];
      artistNames?: string[];
      genres?: string[];
      exclude?: string[];
      limit?: number;
    };

    const limit = Math.min(Math.max(body.limit ?? 24, 6), 40);
    const exclude = new Set((body.exclude ?? []).filter(Boolean));

    const seedArtistIds = Array.from(
      new Set((body.artistIds ?? []).map(rawId).filter((x): x is string => Boolean(x)))
    ).slice(0, 6);

    const seedNames = Array.from(new Set((body.artistNames ?? []).filter(Boolean))).slice(0, 4);
    const seedGenres = Array.from(new Set((body.genres ?? []).filter(Boolean))).slice(0, 3);

    const pool: Track[] = [];
    const hasSeeds = seedArtistIds.length > 0 || seedNames.length > 0 || seedGenres.length > 0;

    if (hasSeeds) {
      // 1. Artist radio — Deezer's own "more like this artist" engine (same + similar artists)
      const radioJobs = seedArtistIds.map((aid) =>
        dz<{ data?: DeezerTrack[] }>(`/artist/${aid}/radio?limit=20`, 900)
      );

      // 2. Top tracks of related artists (keeps recommendations in the same scene / vibe)
      const relatedJobs = seedArtistIds.slice(0, 4).map(async (aid) => {
        const related = await dz<{ data?: Array<{ id?: number }> }>(`/artist/${aid}/related?limit=4`, 3600);
        const ids = (related?.data ?? []).map((a) => a.id).filter((x): x is number => Boolean(x));
        const tops = await Promise.all(
          ids.slice(0, 3).map((rid) => dz<{ data?: DeezerTrack[] }>(`/artist/${rid}/top?limit=6`, 1800))
        );
        return { data: tops.flatMap((t) => t?.data ?? []) };
      });

      // 3. Name / genre driven popular search (phonk, hip-hop etc. from the user's taste)
      const queryJobs = [...seedNames, ...seedGenres].map((q) =>
        dz<{ data?: DeezerTrack[] }>(`/search?q=${encodeURIComponent(q)}&limit=12&order=RANKING`, 900)
      );

      const settled = await Promise.allSettled([...radioJobs, ...relatedJobs, ...queryJobs]);
      for (const r of settled) {
        if (r.status !== 'fulfilled' || !r.value) continue;
        for (const t of r.value.data ?? []) {
          if ((t.rank ?? 0) < MIN_RANK_SEEDED) continue;
          pool.push(mapDeezerTrack(t));
        }
      }
    }

    // 4. Always blend in current hit charts so the feed never looks empty or obscure
    if (pool.length < limit * 2) {
      const chartJobs = [
        dz<{ tracks?: { data?: DeezerTrack[] } }>('/playlist/13640699121', 900).then((p) => ({
          data: p?.tracks?.data ?? [],
        })),
        dz<{ data?: DeezerTrack[] }>('/chart/0/tracks?limit=40', 900),
        dz<{ data?: DeezerTrack[] }>('/chart/116/tracks?limit=25', 900),
        dz<{ data?: DeezerTrack[] }>(`/search?q=${encodeURIComponent('phonk')}&limit=15&order=RANKING`, 900),
      ];
      const settled = await Promise.allSettled(chartJobs);
      for (const r of settled) {
        if (r.status !== 'fulfilled' || !r.value) continue;
        for (const t of r.value.data ?? []) {
          if ((t.rank ?? 0) < (hasSeeds ? MIN_RANK_SEEDED : MIN_RANK_FALLBACK)) continue;
          pool.push(mapDeezerTrack(t));
        }
      }
    }

    // Clean: no covers/karaoke/bootlegs, no already known tracks, no duplicates
    const seen = new Set<string>();
    const cleaned = filterAndRankOriginals(pool, { originalsOnly: true }).filter((t) => {
      if (exclude.has(t.id)) return false;
      if (isCoverOrBootleg(t)) return false;
      if (t.duration > 0 && t.duration < 60) return false;
      const key = `${t.artist.toLowerCase()}::${t.title.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Popularity first, then light shuffle inside the top band so the feed feels fresh each visit
    cleaned.sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0));
    const topBand = cleaned.slice(0, Math.min(cleaned.length, limit * 2));
    const tracks = shuffleInPlace(topBand).slice(0, limit);

    return NextResponse.json({
      tracks,
      personalized: hasSeeds && tracks.length > 0,
    });
  } catch {
    return NextResponse.json({ tracks: [], personalized: false }, { status: 200 });
  }
}
