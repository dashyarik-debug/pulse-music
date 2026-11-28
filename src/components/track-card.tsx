'use client';

import { motion } from 'framer-motion';
import { Play } from 'lucide-react';
import { usePlayer } from '@/store/app';
import { ArtImage } from './art-image';
import { EqBars } from './track-row';
import type { Track } from '@/lib/types';

export function TrackCard({ track, queue, index }: { track: Track; queue: Track[]; index: number }) {
  const isCurrent = usePlayer((s) => s.index >= 0 && s.queue[s.index]?.id === track.id);
  const playing = usePlayer((s) => s.playing);

  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.95 }}
      onClick={() =>
        isCurrent ? usePlayer.getState().togglePlay() : usePlayer.getState().playTracks(queue, index)
      }
      className="group w-[148px] shrink-0 snap-start rounded-3xl bg-white/[0.045] p-3 text-left transition-colors hover:bg-white/[0.08] min-[420px]:w-[160px]"
    >
      <div className="relative overflow-hidden rounded-2xl">
        <ArtImage track={track} className="aspect-square w-full rounded-2xl" />
        <div
          className={`absolute inset-0 flex items-end justify-end bg-gradient-to-t from-black/55 via-transparent to-transparent p-2 transition-opacity ${
            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <span className="grid h-10 w-10 place-items-center rounded-full bg-accent text-black shadow-lg shadow-black/40">
            {isCurrent && playing ? <EqBars className="h-4 w-4 text-black" /> : <Play size={17} fill="currentColor" className="ml-0.5" />}
          </span>
        </div>
      </div>
      <p className={`mt-2.5 truncate text-sm font-semibold leading-tight ${isCurrent ? 'text-accent' : 'text-white'}`}>
        {track.title}
      </p>
      <p className="mt-0.5 truncate text-xs text-white/45">{track.artist}</p>
    </motion.button>
  );
}

export function TrackCardSkeleton() {
  return (
    <div className="w-[148px] shrink-0 rounded-3xl bg-white/[0.04] p-3 min-[420px]:w-[160px]">
      <div className="aspect-square w-full animate-pulse rounded-2xl bg-white/[0.07]" />
      <div className="mt-2.5 h-3.5 w-4/5 animate-pulse rounded-full bg-white/[0.07]" />
      <div className="mt-2 h-3 w-3/5 animate-pulse rounded-full bg-white/[0.05]" />
    </div>
  );
}
