'use client';
import { Play, Tv } from 'lucide-react';
import { releaseQueue } from '@/lib/releases';
import { usePlayer } from '@/store/app';
import { useTurbo } from '@/store/turbo';
import type { Track } from '@/lib/types';

export function ReleaseControls({ tracks, selected }: { tracks: Track[]; selected?: Track }) {
  const tunnel = useTurbo((s) => s.enabled);
  if (tunnel) return null;
  const queue = releaseQueue(tracks);
  const index = selected ? queue.findIndex((t) => t.id === selected.id) : 0;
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
