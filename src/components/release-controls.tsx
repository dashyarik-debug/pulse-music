'use client';
import { Play, Tv } from 'lucide-react';
import { releaseQueue } from '@/lib/releases';
import { usePlayer } from '@/store/app';
import { useTurbo } from '@/store/turbo';
import type { Track } from '@/lib/types';

export function ReleaseControls({ tracks, selected }: { tracks: Track[]; selected?: Track }) {
  const tunnel = useTurbo((s) => s.enabled);
  const blocked = usePlayer((s) => s.restrictedEmbeds);
  if (tunnel) return null;
  const releases = releaseQueue(tracks);
  const requested = selected ? releases.find((t) => t.id === selected.id) : undefined;
  const queue = releases.flatMap((t) => {
    const ids = t.youtubeCandidates.filter((id) => !blocked[id]);
    return ids.length ? [{ ...t, youtubeId: ids[0], youtubeCandidates: ids }] : [];
  });
  const index = selected ? queue.findIndex((t) => t.id === selected.id) : 0;
  if (requested && index < 0)
    return (
      <a
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          e.stopPropagation();
          usePlayer.getState().setPlaying(false);
        }}
        href={'https://www.youtube.com/watch?v=' + requested.youtubeId}
        aria-label={'Открыть в YouTube · ' + requested.title}
        className="rounded-full bg-accent/10 text-accent text-xs font-bold py-2.5 px-2"
      >
        YouTube ↗
      </a>
    );
  if (index < 0 || !queue.length) return null;
  return (
    <button
      type="button"
      aria-label={
        selected
          ? 'Открыть студийную запись «' + selected.title + '» в плеере YouTube'
          : 'Слушать в плеере YouTube · ' + queue.length
      }
      onClick={(event) => {
        event.stopPropagation();
        usePlayer.getState().playTracks(queue, index, { shuffle: false, official: true });
      }}
      className={
        selected
          ? 'min-h-10 inline-flex items-center gap-1 rounded-xl px-2 text-xs font-bold text-white/85 hover:bg-white/10'
          : 'inline-flex min-h-11 items-center gap-2 rounded-full bg-white/10 px-4 py-2.5 text-sm font-bold hover:bg-white/15'
      }
    >
      {selected ? <Tv size={16} className="text-accent" /> : <Play size={16} fill="currentColor" />}
      {selected ? 'YouTube' : 'YouTube · ' + queue.length}
    </button>
  );
}
