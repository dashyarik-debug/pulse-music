'use client';

import { Play, Shuffle } from 'lucide-react';
import { usePlayer } from '@/store/app';
import type { Track } from '@/lib/types';

export function CollectionPlayButtons({ tracks }: { tracks: Track[] }) {
  if (!tracks.length) return null;
  return (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={() => usePlayer.getState().playTracks(tracks, 0)}
        className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-black text-black shadow-lg shadow-accent/25 transition-transform active:scale-95"
      >
        <Play size={16} fill="currentColor" /> Слушать
      </button>
      <button
        type="button"
        aria-label="Перемешать"
        onClick={() => usePlayer.getState().playTracks(tracks, 0, { shuffle: true })}
        className="grid h-10 w-10 place-items-center rounded-full border border-white/15 bg-white/[0.06] text-white/80 transition-transform active:scale-90"
      >
        <Shuffle size={16} />
      </button>
    </div>
  );
}
