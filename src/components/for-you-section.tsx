'use client';
import { clientTimeout } from '@/lib/client-timeout';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Play, RefreshCw, Shuffle, Sparkles, Wand2 } from 'lucide-react';
import { useLibrary, usePlayer } from '@/store/app';
import { useMounted } from '@/lib/hooks';
import { TrackCard, TrackCardSkeleton } from './track-card';
import type { Track } from '@/lib/types';

/** Builds taste seeds from the user's likes, downloads and listening history. */
function useTasteSeeds() {
  const likes = useLibrary((s) => s.likes);
  const downloads = useLibrary((s) => s.downloads);
  const history = useLibrary((s) => s.history);

  return useMemo(() => {
    const scored = new Map<string, { track: Track; score: number; at: number }>();

    const push = (track: Track, score: number, at: number) => {
      if (!track?.id || track.isLive) return;
      const prev = scored.get(track.id);
      scored.set(track.id, {
        track,
        score: (prev?.score ?? 0) + score,
        at: Math.max(prev?.at ?? 0, at),
      });
    };

    for (const e of Object.values(likes)) push(e.track, 5, e.likedAt);
    for (const d of Object.values(downloads)) push(d.track, 4, d.savedAt);
    for (const h of Object.values(history)) push(h.track, Math.min(1 + h.plays, 4), h.playedAt);

    const ranked = Array.from(scored.values()).sort((a, b) => b.score - a.score || b.at - a.at);

    const artistIds: string[] = [];
    const artistNames: string[] = [];
    const genres: string[] = [];
    const exclude: string[] = [];

    for (const { track } of ranked) {
      exclude.push(track.id);
      if (track.artistId && !artistIds.includes(track.artistId)) artistIds.push(track.artistId);
      else if (!track.artistId && track.artist && !artistNames.includes(track.artist))
        artistNames.push(track.artist);
      if (track.genre && !genres.includes(track.genre)) genres.push(track.genre);
    }

    return {
      artistIds: artistIds.slice(0, 6),
      artistNames: artistNames.slice(0, 4),
      genres: genres.slice(0, 3),
      exclude: exclude.slice(0, 120),
      seedCount: ranked.length,
      topArtists: ranked
        .map((r) => r.track.artist)
        .filter((v, i, arr) => arr.indexOf(v) === i)
        .slice(0, 3),
    };
  }, [likes, downloads, history]);
}

export function ForYouSection() {
  const mounted = useMounted();
  const seeds = useTasteSeeds();
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [personalized, setPersonalized] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);

  const seedSignature = `${seeds.artistIds.join(',')}|${seeds.artistNames.join(',')}|${seeds.genres.join(',')}`;

  useEffect(() => {
    if (!mounted) return;
    let alive = true;

    const controller = new AbortController();
    fetch('/api/recommend', {
      signal: clientTimeout(9500, controller.signal),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        artistIds: seeds.artistIds,
        artistNames: seeds.artistNames,
        genres: seeds.genres,
        exclude: seeds.exclude,
        limit: 24,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { tracks?: Track[]; personalized?: boolean } | null) => {
        if (!alive) return;
        if (!data) return setTracks([]);
        setTracks(data.tracks ?? []);
        setPersonalized(Boolean(data.personalized));
      })
      .catch(() => alive && setTracks([]))
      .finally(() => alive && setLoading(false));

    return () => {
      alive = false;
      controller.abort();
    };
  }, [mounted, seedSignature, reloadKey, seeds.artistIds, seeds.artistNames, seeds.genres, seeds.exclude]);

  if (mounted && tracks && tracks.length === 0 && !loading) return null;

  return (
    <section className="pt-7">
      <div className="mb-3 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 font-display text-[17px] font-bold tracking-tight text-white">
            <Wand2 size={16} className="shrink-0 text-accent" />
            Для тебя
          </h2>
          <p className="mt-0.5 truncate text-xs text-white/45">
            {personalized && seeds.topArtists.length > 0
              ? `Похоже на ${seeds.topArtists.slice(0, 2).join(', ')} · только популярное`
              : 'Лайкай и слушай треки — подборка настроится под твой вкус'}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="Обновить подборку"
            onClick={() => {
              setLoading(true);
              setReloadKey((k) => k + 1);
            }}
            className="grid h-9 w-9 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white/60 transition-colors hover:text-accent active:scale-90"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
          {tracks && tracks.length > 0 && (
            <>
              <button
                type="button"
                aria-label="Перемешать подборку"
                onClick={() => usePlayer.getState().playTracks(tracks, 0, { shuffle: true })}
                className="grid h-9 w-9 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white/70 transition-colors hover:text-white active:scale-90"
              >
                <Shuffle size={14} />
              </button>
              <button
                type="button"
                aria-label="Слушать подборку"
                onClick={() => usePlayer.getState().playTracks(tracks, 0)}
                className="grid h-9 w-9 place-items-center rounded-full bg-accent text-black shadow-lg shadow-accent/20 transition-transform active:scale-90"
              >
                <Play size={15} fill="currentColor" className="ml-0.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {personalized && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/10 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-accent"
        >
          <Sparkles size={11} /> Подобрано по твоему вкусу
        </motion.div>
      )}

      <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
        {tracks
          ? tracks.map((t, i) => <TrackCard key={t.id} track={t} queue={tracks} index={i} />)
          : Array.from({ length: 6 }, (_, i) => <TrackCardSkeleton key={i} />)}
      </div>
    </section>
  );
}
