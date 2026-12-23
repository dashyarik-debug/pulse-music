'use client';

import { Check, Download, Loader2, Radio } from 'lucide-react';
import { motion } from 'framer-motion';
import { useLibrary, usePlayer } from '@/store/app';
import { useMounted } from '@/lib/hooks';
import { saveTrackOffline } from '@/lib/download';
import type { Track } from '@/lib/types';

export function DownloadButton({
  track,
  size = 17,
  className = '',
  showLabel = false,
}: {
  track: Track;
  size?: number;
  className?: string;
  showLabel?: boolean;
}) {
  const mounted = useMounted();
  const saved = useLibrary((s) => !!s.downloads[track.id]);
  const progress = usePlayer((s) => s.dlProgress[track.id]);
  const error = usePlayer((s) => s.dlErrors[track.id]);
  const inProgress = progress !== undefined && progress < 1;

  if (!saved && (track.source === 'audius' || track.audioId || track.licensed) && !track.downloadable)
    return null;
  if (track.isLive) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-accent"
        title="Прямой эфир 24/7"
      >
        <Radio size={11} /> LIVE
      </span>
    );
  }

  const start = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (saved || inProgress) return;
    void saveTrackOffline(track);
  };

  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.85 }}
      onClick={start}
      aria-label={saved ? 'Скачано в приложение' : 'Скачать в приложение'}
      title={saved ? 'Скачано в приложение (Медиатека → Скачанные)' : 'Скачать трек в приложение'}
      className={`relative flex shrink-0 items-center gap-1.5 rounded-full p-2 transition-colors ${
        mounted && saved
          ? 'text-accent'
          : inProgress
            ? 'text-accent'
            : error
              ? 'text-red-400'
              : 'text-white/45 hover:text-white/90'
      } ${className}`}
    >
      {inProgress ? (
        (progress ?? 0) <= 0.12 ? (
          <Loader2 size={size} className="animate-spin text-accent" />
        ) : (
          <span className="relative grid place-items-center" style={{ width: size, height: size }}>
            <svg viewBox="0 0 24 24" className="absolute inset-0 h-full w-full -rotate-90">
              <circle cx="12" cy="12" r="10" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2.6" />
              <circle
                cx="12"
                cy="12"
                r="10"
                fill="none"
                stroke="var(--color-accent)"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 10}
                strokeDashoffset={(1 - (progress ?? 0)) * 2 * Math.PI * 10}
              />
            </svg>
          </span>
        )
      ) : mounted && saved ? (
        <Check size={size} strokeWidth={2.6} />
      ) : (
        <Download size={size} strokeWidth={2.2} />
      )}
      {showLabel && (
        <span className="text-xs font-extrabold">
          {inProgress
            ? `${Math.round((progress ?? 0) * 100)}%`
            : mounted && saved
              ? 'В приложении'
              : 'Скачать'}
        </span>
      )}
    </motion.button>
  );
}
