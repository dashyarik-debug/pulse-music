'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, Pause, Play, SkipForward } from 'lucide-react';
import { usePlayer } from '@/store/app';
import { ArtImage } from './art-image';
import { LikeButton } from './like-button';

export function MiniPlayer() {
  const error = usePlayer((s) => s.playbackError);
  const track = usePlayer((s) => (s.index >= 0 ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing);
  const resolvingFull = usePlayer((s) => s.resolvingFull);
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const total = duration > 0 ? duration : track?.duration || 0;
  const pct = total > 0 ? Math.min((currentTime / total) * 100, 100) : 0;

  return (
    <AnimatePresence>
      {track && (
        <motion.div
          key={track.id}
          initial={{ y: 56, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 56, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 36 }}
          className="pointer-events-auto relative flex items-center gap-1 pr-2 mx-2 mb-2 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#16161f]/90 shadow-2xl shadow-black/50 backdrop-blur-2xl"
        >
          <button
            type="button"
            onClick={() => usePlayer.getState().setExpanded(true)}
            className="flex min-w-0 flex-1 items-center gap-3 p-2.5 text-left"
            aria-label="Открыть плеер"
          >
            <ArtImage track={track} className="h-11 w-11 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-white">{track.title}</p>
              <p className="truncate text-xs text-white/45">
                {error || (resolvingFull ? 'Подключение…' : track.artist)}
              </p>
            </div>
          </button>
          <div className="flex shrink-0 items-center">
            <LikeButton track={track} size={17} />
            <button
              type="button"
              aria-label={playing ? 'Пауза' : 'Играть'}
              onClick={() => usePlayer.getState().togglePlay()}
              className="grid h-10 w-10 place-items-center rounded-full bg-accent text-black transition-transform active:scale-90"
            >
              {resolvingFull ? (
                <Loader2 size={19} className="animate-spin text-black" />
              ) : playing ? (
                <Pause size={21} fill="currentColor" />
              ) : (
                <Play size={21} fill="currentColor" className="ml-0.5" />
              )}
            </button>
            <button
              type="button"
              aria-label="Следующий трек"
              onClick={() => usePlayer.getState().next()}
              className="grid h-11 w-10 place-items-center rounded-full text-white/70 transition-transform active:scale-90"
            >
              <SkipForward size={18} fill="currentColor" />
            </button>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/10">
            <div
              className="h-full bg-accent transition-[width] duration-300 ease-linear"
              style={{ width: `${pct}%` }}
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
