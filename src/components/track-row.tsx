'use client';

import { CatalogCheck, checkCatalog, cancelCheck, wantsLookup } from './catalog-check';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { useLibrary, usePlayer } from '@/store/app';
import { formatDuration } from '@/lib/format';
import { ArtImage } from './art-image';
import { LikeButton } from './like-button';
import { ReleaseControls } from './release-controls';
import { releaseIds } from '@/lib/releases';
import { DownloadButton } from './download-button';
import type { Track } from '@/lib/types';

export function EqBars({ className = '' }: { className?: string }) {
  return (
    <span className={`eq ${className}`} aria-hidden>
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

export function TrackRow({
  track,
  queue,
  index,
  onPlay,
  trailing,
  showIndex,
}: {
  track: Track;
  queue?: Track[];
  index?: number;
  onPlay?: () => void;
  trailing?: React.ReactNode;
  showIndex?: number;
}) {
  const isCurrent = usePlayer((s) => s.index >= 0 && s.queue[s.index]?.id === track.id);
  const saved = useLibrary((s) => Boolean(s.downloads[track.id]));
  const playing = usePlayer((s) => s.playing);

  const official = releaseIds(track).length > 0;
  const handlePlay = () => {
    cancelCheck();
    if (onPlay) return onPlay();
    if (wantsLookup(track) && !(isCurrent && (playing || usePlayer.getState().officialMode)))
      return void checkCatalog(track, queue ?? [track]);
    if (isCurrent) {
      usePlayer.getState().togglePlay();
    } else if (queue) {
      const downloads = useLibrary.getState().downloads;
      const available = queue.filter((t) => t.isFullAudio || t.directAudioUrl || t.isLive || downloads[t.id]);
      const at = available.findIndex((t) => t.id === track.id);
      if (at >= 0) usePlayer.getState().playTracks(available, at);
      else usePlayer.getState().playTracks(queue, index ?? queue.findIndex((t) => t.id === track.id));
    } else {
      usePlayer.getState().playTrack(track);
    }
  };

  return (
    <>
      <motion.div
        role="button"
        tabIndex={0}
        onClick={handlePlay}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            handlePlay();
          }
        }}
        whileTap={{ scale: 0.985 }}
        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl px-2 py-2 text-left transition-colors hover:bg-white/[0.045] active:bg-white/[0.07]"
      >
        {typeof showIndex === 'number' ? (
          <span className="w-6 shrink-0 text-center text-xs font-bold tabular-nums text-white/35">
            {isCurrent && playing ? <EqBars className="mx-auto h-3.5 w-3.5 text-accent" /> : showIndex}
          </span>
        ) : (
          <div className="relative shrink-0">
            <ArtImage track={track} className="h-12 w-12 rounded-xl" />
            {isCurrent && (
              <div className="absolute inset-0 grid place-items-center rounded-xl bg-black/55">
                {playing ? (
                  <EqBars className="h-4 w-4 text-accent" />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                )}
              </div>
            )}
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p
              className={`truncate text-[15px] font-semibold leading-tight ${isCurrent ? 'text-accent' : 'text-white'}`}
            >
              {track.title}
            </p>
            {!saved && !track.isFullAudio && !track.directAudioUrl && !track.isLive && (
              <span
                className="shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-white/55"
                title="Поиск доступной записи при запуске"
              >
                Каталог
              </span>
            )}
            {track.explicit && (
              <span className="shrink-0 rounded bg-white/15 px-1 py-0.5 text-[9px] font-black uppercase leading-none text-white/65">
                E
              </span>
            )}
            {track.versionLabel && !track.isLive && (
              <span
                title={`Студийной записи не найдено — играет версия «${track.versionLabel}»`}
                className="shrink-0 rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-extrabold uppercase leading-none text-amber-300"
              >
                {track.versionLabel}
              </span>
            )}
            {(saved || track.isFullAudio || track.directAudioUrl) && !track.isLive && (
              <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase leading-none text-accent">
                {saved ? 'Офлайн' : 'Аудио'}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-white/45">
            {track.artistId ? (
              <Link
                href={`/artist/${track.artistId}`}
                onClick={(e) => e.stopPropagation()}
                className="hover:text-white hover:underline"
              >
                {track.artist}
              </Link>
            ) : (
              track.artist
            )}
            {track.album && !track.isLive ? <span className="text-white/25"> · {track.album}</span> : null}
          </p>
        </div>

        {!track.isLive && track.duration > 0 && (
          <span className="hidden shrink-0 text-xs tabular-nums text-white/35 min-[380px]:block">
            {formatDuration(track.duration)}
          </span>
        )}

        <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
          <LikeButton track={track} />
          {trailing ??
            (official && !saved && !track.isFullAudio && !track.directAudioUrl ? (
              <ReleaseControls tracks={queue ?? [track]} selected={track} />
            ) : (
              <DownloadButton track={track} />
            ))}
        </div>
      </motion.div>
      <CatalogCheck track={track} queue={queue ?? [track]} />
    </>
  );
}

export function TrackRowSkeleton() {
  return (
    <div className="flex w-full items-center gap-3 px-2 py-2">
      <div className="h-12 w-12 shrink-0 animate-pulse rounded-xl bg-white/[0.07]" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3.5 w-3/5 animate-pulse rounded-full bg-white/[0.08]" />
        <div className="h-3 w-2/5 animate-pulse rounded-full bg-white/[0.05]" />
      </div>
      <div className="h-8 w-16 animate-pulse rounded-full bg-white/[0.05]" />
    </div>
  );
}
