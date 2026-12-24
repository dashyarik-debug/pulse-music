'use client';

import { releaseIds } from '@/lib/releases';
import { ReleaseControls } from './release-controls';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  Disc3,
  FileAudio,
  FileDown,
  Link2,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useLibrary, usePlayer } from '@/store/app';
import { useTurbo } from '@/store/turbo';
import { formatDuration } from '@/lib/format';
import { saveLocalFile } from '@/lib/local-music';
import { saveTrackAsFile } from '@/lib/download';
import { ArtImage } from './art-image';
import { LikeButton } from './like-button';
import { DownloadButton } from './download-button';
import { LockScreenLikeToggle } from './lockscreen-like-toggle';
import { EqBars } from './track-row';

function Slider({
  value,
  max,
  onChange,
  ariaLabel,
  thin = false,
}: {
  value: number;
  max: number;
  onChange: (v: number) => void;
  ariaLabel: string;
  thin?: boolean;
}) {
  const pct = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  return (
    <input
      type="range"
      min={0}
      max={max > 0 ? max : 100}
      step={0.1}
      value={Number.isFinite(value) ? value : 0}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label={ariaLabel}
      className={`slider w-full ${thin ? 'slider-thin' : ''}`}
      style={{ '--p': `${pct}%` } as React.CSSProperties}
    />
  );
}

export function FullPlayer() {
  const expanded = usePlayer((s) => s.expanded);
  const track = usePlayer((s) => (s.index >= 0 ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing);
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const volume = usePlayer((s) => s.volume);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const activeYoutubeId = usePlayer((s) => s.activeYoutubeId);
  const blocked = usePlayer((s) => s.restrictedEmbeds);
  const candidateIndex = usePlayer((s) => s.activeYoutubeIndex);
  const activeYoutubeCandidates = usePlayer((s) => s.activeYoutubeCandidates);
  const resolvingFull = usePlayer((s) => s.resolvingFull);
  const officialMode = usePlayer((s) => s.officialMode);
  const videoViewMode = usePlayer((s) => s.videoViewMode);
  const playbackError = usePlayer((s) => s.playbackError);

  const [findingClip, setFindingClip] = useState(false);
  const localCopy = useLibrary((s) => !!track && !!s.downloads[track.id]);
  const findClip = async (recording = false) => {
    if (!track || findingClip) return;
    const nonce = usePlayer.getState().streamNonce;
    setFindingClip(true);
    try {
      const params = new URLSearchParams({
        id: track.id,
        title: track.title,
        artist: track.artist,
        duration: String(track.duration),
      });
      if (recording) params.set('mode', 'recording');
      const r = await fetch('/api/resolve?' + params, { signal: AbortSignal.timeout(14000) });
      const data = await r.json();
      const player = usePlayer.getState();
      if (player.streamNonce !== nonce || !player.expanded || document.hidden) return;
      if (!r.ok || !data.youtubeCandidates?.length) throw new Error();
      if (recording) {
        player.playTracks(
          [{ ...track, youtubeId: data.youtubeCandidates[0], youtubeCandidates: data.youtubeCandidates }],
          0,
          { official: true, shuffle: false },
        );
        return;
      }
      player.setYoutubeResolution(data.youtubeCandidates);
      usePlayer.setState({ videoViewMode: 'video', playbackError: null, playing: true, resolvingFull: true });
    } catch {
      if (usePlayer.getState().streamNonce === nonce)
        usePlayer
          .getState()
          .setPlaybackError(
            recording
              ? 'Студийная запись на YouTube не найдена.'
              : 'Видео не найдено. Добавь свой аудиофайл.',
          );
    } finally {
      setFindingClip(false);
    }
  };
  const [showQueue, setShowQueue] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [attaching, setAttaching] = useState(false);
  const [attachMsg, setAttachMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const tunnelOn = useTurbo((s) => s.enabled);
  // Clip mode loads youtube.com directly — hide it entirely while the VPN tunnel is active
  const hasVideoOption = Boolean(activeYoutubeId && !blocked[activeYoutubeId]) && !track?.isLive && !tunnelOn;

  const statusLabel = !track
    ? ''
    : playbackError
      ? 'Источники записи'
      : track.isLive
        ? 'Прямой эфир · Радио 24/7'
        : resolvingFull
          ? 'Подключение полного трека…'
          : hasVideoOption && videoViewMode === 'video'
            ? officialMode
              ? 'YouTube · Студийная запись'
              : 'Видео · Оставь плеер открытым'
            : 'Аудио';

  const handleSaveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!track || !linkInput.trim()) return;
    setAttaching(true);
    setAttachMsg(null);
    try {
      const res = await fetch('/api/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackId: track.id, url: linkInput.trim() }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        youtubeId?: string | null;
        directAudioUrl?: string | null;
        error?: string;
      };
      if (usePlayer.getState().currentTrack()?.id !== track.id) return;
      if (!res.ok) {
        setAttachMsg(data.error ?? 'Ошибка сохранения');
      } else {
        usePlayer.getState().setPlaybackError(null);
        if (data.youtubeId) {
          usePlayer.getState().updateTrackInQueue(track.id, {
            youtubeId: data.youtubeId,
            youtubeCandidates: [data.youtubeId],
            directAudioUrl: undefined,
            isFullAudio: false,
          });
          usePlayer.getState().setYoutubeResolution([data.youtubeId]);
          usePlayer.getState().bumpStreamNonce();
        } else if (data.directAudioUrl) {
          usePlayer.getState().updateTrackInQueue(track.id, {
            directAudioUrl: data.directAudioUrl,
            isFullAudio: true,
            youtubeId: undefined,
            youtubeCandidates: [],
          });
          usePlayer.getState().setActiveYoutubeId(null);
          usePlayer.getState().bumpStreamNonce();
          usePlayer.getState().setPlaying(true);
        }
        setLinkInput('');
        setShowAttach(false);
      }
    } catch {
      setAttachMsg('Ошибка сети');
    } finally {
      setAttaching(false);
    }
  };

  const handleAttachFile = async (file: File) => {
    if (!track) return;
    setAttaching(true);
    setAttachMsg(null);
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('title', track.title);
      form.set('artist', track.artist);
      if (track.album) form.set('album', track.album);
      if (track.artworkLarge || track.artwork)
        form.set('artworkUrl', track.artworkLarge ?? track.artwork ?? '');
      form.set('deviceId', useLibrary.getState().ensureDeviceId());
      form.set('attachToTrackId', track.id);

      const res =
        process.env.NEXT_PUBLIC_CLOUD_UPLOADS === '1' && navigator.onLine && file.size < 4_000_000
          ? await fetch('/api/uploads', { method: 'POST', body: form }).catch(() => null)
          : null;
      if (!res?.ok) {
        await saveLocalFile(file, track);
        if (usePlayer.getState().currentTrack()?.id === track.id) {
          usePlayer.getState().bumpStreamNonce();
          usePlayer.getState().setPlaying(true);
        }
        setShowAttach(false);
        return;
      }
      const data = (await res.json()) as { track?: { id: string }; error?: string };
      if (!res.ok || !data.track) {
        setAttachMsg(data.error ?? 'Не удалось загрузить файл');
      } else {
        const directUrl = `/api/stream/${data.track.id}`;
        usePlayer.getState().setPlaybackError(null);
        usePlayer.getState().updateTrackInQueue(track.id, {
          directAudioUrl: directUrl,
          isFullAudio: true,
          youtubeId: undefined,
          youtubeCandidates: [],
        });
        usePlayer.getState().setActiveYoutubeId(null);
        usePlayer.getState().bumpStreamNonce();
        setShowAttach(false);
      }
    } catch (error) {
      setAttachMsg(error instanceof Error ? error.message : 'Ошибка при загрузке файла');
    } finally {
      setAttaching(false);
    }
  };

  const effectiveMax = duration > 0 ? duration : track?.duration || 1;

  return (
    <AnimatePresence>
      {expanded && track && (
        <motion.div
          key="full-player"
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', stiffness: 380, damping: 40 }}
          className="fixed inset-0 z-50 mx-auto flex h-dvh w-full max-w-[520px] flex-col overflow-hidden bg-[#0a0a10]"
          role="dialog"
          aria-modal="true"
          aria-label="Плеер"
        >
          {/* Ambient blurred artwork backdrop */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <ArtImage
              track={track}
              preferLarge
              className="absolute inset-[-15%] h-[130%] w-[130%] scale-110 opacity-40 blur-[70px] saturate-150"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-[#0a0a10]/75 to-[#0a0a10]" />
          </div>

          <div className="full-content relative z-10 flex h-full flex-col overflow-y-auto overscroll-contain">
            {/* Top bar */}
            <div
              className="flex items-center justify-between px-4 pt-3"
              style={{ marginTop: 'env(safe-area-inset-top)' }}
            >
              <button
                type="button"
                aria-label="Свернуть плеер"
                onClick={() => usePlayer.getState().setExpanded(false)}
                className="grid h-11 w-11 place-items-center rounded-full text-white/70 transition-colors hover:text-white active:scale-90"
              >
                <ChevronDown size={26} />
              </button>
              <div className="text-center">
                <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-white/40">
                  {playbackError
                    ? 'Воспроизведение остановлено'
                    : resolvingFull
                      ? 'Подключение'
                      : playing
                        ? 'Сейчас играет'
                        : 'Пауза'}
                </p>
                <p className="mt-0.5 text-[11px] font-semibold text-accent">{statusLabel}</p>
              </div>
              <button
                type="button"
                aria-label="Очередь"
                onClick={() => setShowQueue((v) => !v)}
                className={`grid h-11 w-11 place-items-center rounded-full transition-colors active:scale-90 ${
                  showQueue ? 'text-accent' : 'text-white/70 hover:text-white'
                }`}
              >
                <ListMusic size={21} />
              </button>
            </div>

            {/* Artwork OR Full 16:9 Official Video Stage */}
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-3 min-h-0">
              {hasVideoOption && videoViewMode === 'video' ? (
                <div className="w-full max-w-[440px]">
                  <div
                    id="video-slot"
                    className="aspect-video min-h-[200px] w-full overflow-hidden rounded-2xl bg-black/40 ring-1 ring-white/10"
                  />
                  <p className="mt-2 text-center text-xs text-white/65">
                    При сворачивании запись приостановится ·{' '}
                    <a
                      target="_blank"
                      rel="noopener noreferrer"
                      href={'https://www.youtube.com/watch?v=' + activeYoutubeId}
                      className="text-accent underline"
                      onClick={() => usePlayer.getState().setPlaying(false)}
                    >
                      Открыть в YouTube
                    </a>
                  </p>
                </div>
              ) : (
                <motion.div
                  key={track.id}
                  initial={{ scale: 0.92, opacity: 0.4 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                  className="cover-art w-full max-w-[350px]"
                >
                  <ArtImage
                    track={track}
                    preferLarge
                    className="aspect-square w-full rounded-[28px] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] ring-1 ring-white/10"
                  />
                </motion.div>
              )}

              {/* Cover (Background Native Audio) / Video Clip view switch */}
              {!track.isLive && (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  {videoViewMode === 'cover' &&
                    !(activeYoutubeId && blocked[activeYoutubeId] && playbackError) && (
                      <ReleaseControls tracks={queue} selected={track} />
                    )}
                  {!officialMode &&
                    !tunnelOn &&
                    videoViewMode === 'cover' &&
                    !releaseIds(track).length &&
                    /^(it|dz)_/.test(track.id) && (
                      <button
                        type="button"
                        disabled={findingClip}
                        onClick={() => findClip(true)}
                        className="rounded-full bg-accent/10 px-3 py-2 text-xs font-bold text-accent"
                      >
                        {findingClip ? 'Поиск…' : 'Студийная запись · YouTube'}
                      </button>
                    )}
                  {!activeYoutubeId && !tunnelOn && /^(it|dz)_/.test(track.id) && (
                    <button
                      type="button"
                      disabled={findingClip}
                      onClick={() => findClip()}
                      className="flex items-center gap-1 rounded-full bg-white/5 px-3 py-1.5 text-xs text-white/75"
                    >
                      <Tv size={13} />
                      {findingClip ? 'Поиск…' : 'Найти клип'}
                    </button>
                  )}
                  {hasVideoOption && !officialMode && (
                    <div className="inline-flex rounded-full border border-white/10 bg-white/[0.06] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => usePlayer.getState().setVideoViewMode('cover')}
                        className={`flex items-center gap-1 rounded-full px-3 py-1 font-bold transition-colors ${
                          videoViewMode === 'cover'
                            ? 'bg-accent text-black'
                            : 'text-white/60 hover:text-white'
                        }`}
                      >
                        <Disc3 size={12} /> Аудио
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          usePlayer.setState({
                            videoViewMode: 'video',
                            playing: true,
                            playbackError: null,
                            resolvingFull: true,
                          })
                        }
                        className={`flex items-center gap-1 rounded-full px-3 py-1 font-bold transition-colors ${
                          videoViewMode === 'video'
                            ? 'bg-accent text-black'
                            : 'text-white/60 hover:text-white'
                        }`}
                      >
                        <Tv size={12} /> Клип
                      </button>
                    </div>
                  )}

                  {hasVideoOption &&
                    videoViewMode === 'video' &&
                    candidateIndex + 1 < activeYoutubeCandidates.length && (
                      <button
                        type="button"
                        onClick={() => usePlayer.getState().tryNextYoutubeCandidate()}
                        title="Переключить источник"
                        className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-white/75 hover:border-accent/50 hover:text-white"
                      >
                        <RefreshCw size={11} className="text-accent" />{' '}
                        {officialMode ? 'Другая публикация' : 'Другой клип'}
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={() => setShowAttach((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-3 py-1 text-[11px] font-semibold text-white/75 transition-colors hover:border-accent/50 hover:text-white"
                  >
                    <Link2 size={12} className="text-accent" />
                    Свой MP3 / ссылка
                  </button>

                  <LockScreenLikeToggle />
                </div>
              )}

              {playbackError && (
                <p className="mt-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-center text-xs font-semibold text-amber-200">
                  {playbackError}
                  {!track.isLive && videoViewMode !== 'video' && !showAttach && (
                    <button
                      type="button"
                      className="block mx-auto py-2 underline"
                      onClick={() => setShowAttach(true)}
                    >
                      Добавить свой файл
                    </button>
                  )}
                  {!tunnelOn && activeYoutubeId && /^[\w-]{11}$/.test(activeYoutubeId) && (
                    <a
                      className="block mx-auto my-2 w-fit rounded-full bg-accent px-4 py-2 text-black"
                      href={`https://www.youtube.com/watch?v=${activeYoutubeId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Открыть на YouTube
                    </a>
                  )}
                </p>
              )}
            </div>

            {/* Attach Full MP3 / Official YouTube modal drawer */}
            {showAttach && (
              <div className="mx-5 mb-3 rounded-2xl border border-accent/30 bg-[#14141d]/95 p-3.5 shadow-xl">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-white">Свой MP3-файл или ссылка YouTube</p>
                  <button
                    type="button"
                    onClick={() => setShowAttach(false)}
                    className="rounded-full p-1 text-white/50 hover:text-white"
                  >
                    <X size={15} />
                  </button>
                </div>
                <form onSubmit={handleSaveLink} className="mt-2.5 flex gap-2">
                  <input
                    value={linkInput}
                    onChange={(e) => setLinkInput(e.target.value)}
                    placeholder="Ссылка YouTube или прямой .mp3 URL…"
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-accent"
                  />
                  <button
                    type="submit"
                    disabled={attaching || !linkInput.trim()}
                    className="shrink-0 rounded-xl bg-accent px-3.5 py-2 text-xs font-extrabold text-black disabled:opacity-40"
                  >
                    {attaching ? <Loader2 size={14} className="animate-spin" /> : 'ОК'}
                  </button>
                </form>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.mp3,.m4a,.flac,.wav,.ogg"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleAttachFile(f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={attaching}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-white/80 hover:bg-white/10"
                  >
                    <FileAudio size={13} className="text-accent" /> Выбрать MP3/FLAC с телефона
                  </button>
                  {attachMsg && <span className="truncate text-[11px] text-red-400">{attachMsg}</span>}
                </div>
              </div>
            )}

            {showQueue ? (
              <div className="relative z-10 mx-auto mb-2 max-h-[28%] w-full overflow-y-auto px-4 min-h-0">
                <p className="px-2 pb-2 text-xs font-bold uppercase tracking-[0.2em] text-white/40">
                  Далее в очереди
                </p>
                {queue.map((t, i) => (
                  <button
                    key={`${t.id}-${i}`}
                    type="button"
                    onClick={() => usePlayer.getState().playTracks(queue, i, { official: officialMode })}
                    className={`flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-white/5 ${
                      i === index ? 'opacity-40' : ''
                    }`}
                  >
                    <ArtImage track={t} className="h-9 w-9 rounded-lg" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">{t.title}</span>
                    {i === index && playing && <EqBars className="h-3.5 w-3.5 text-accent" />}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Meta + actions */}
            <div className="flex items-start justify-between gap-3 px-5">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-xl font-bold leading-tight text-white">
                  {track.title}
                  {track.versionLabel ? (
                    <span className="ml-2 inline-block rounded-md bg-amber-400/20 px-2 py-0.5 align-middle text-[10px] font-extrabold uppercase text-amber-300">
                      {track.versionLabel}
                    </span>
                  ) : null}
                </h2>
                <p className="mt-1 truncate text-sm text-white/55">
                  {track.artistId ? (
                    <Link
                      href={`/artist/${track.artistId}`}
                      onClick={() => usePlayer.getState().setExpanded(false)}
                      className="font-semibold text-white/80 hover:text-accent"
                    >
                      {track.artist}
                    </Link>
                  ) : (
                    track.artist
                  )}
                  {track.album ? (
                    track.albumId ? (
                      <>
                        {' · '}
                        <Link
                          href={`/album/${track.albumId}`}
                          onClick={() => usePlayer.getState().setExpanded(false)}
                          className="text-white/45 hover:text-white"
                        >
                          {track.album}
                        </Link>
                      </>
                    ) : (
                      <span className="text-white/35"> · {track.album}</span>
                    )
                  ) : null}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1 pt-0.5">
                <LikeButton track={track} size={22} />
                <DownloadButton
                  track={track}
                  size={16}

                  className="border border-white/15 bg-white/[0.06] px-3 py-1.5"
                />
                {!track.isLive &&
                  (localCopy ||
                    !(track.source === 'audius' || track.audioId || track.licensed) ||
                    track.downloadable) && (
                    <button
                      type="button"
                      aria-label="Сохранить файл в загрузки телефона"
                      title="Сохранить файл в загрузки телефона"
                      onClick={() => void saveTrackAsFile(track)}
                      className="grid place-items-center rounded-full p-2 text-white/40 transition-colors hover:text-white/85"
                    >
                      <FileDown size={18} />
                    </button>
                  )}
              </div>
            </div>

            {/* Seek or Live Stream bar */}
            <div className="px-6 pt-3">
              {track.isLive ? (
                <div className="flex items-center justify-between rounded-2xl border border-accent/25 bg-accent/10 px-4 py-2.5">
                  <span className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-accent">
                    <Radio size={14} className="animate-pulse" /> Прямой эфир 24/7
                  </span>
                  <span className="text-[11px] font-semibold text-white/60">Оригинальные хиты без пауз</span>
                </div>
              ) : (
                <>
                  <Slider
                    value={currentTime}
                    max={effectiveMax}
                    onChange={(v) => usePlayer.getState().seek(v)}
                    ariaLabel="Перемотка"
                  />
                  <div className="mt-1 flex justify-between text-[11px] font-medium tabular-nums text-white/40">
                    <span>{formatDuration(currentTime)}</span>
                    <span>-{formatDuration(Math.max(effectiveMax - currentTime, 0))}</span>
                  </div>
                </>
              )}
            </div>

            {/* Transport */}
            <div className="flex items-center justify-between px-6 pt-1">
              <button
                type="button"
                aria-label="Перемешать"
                onClick={() => usePlayer.getState().toggleShuffle()}
                className={`grid h-12 w-12 place-items-center rounded-full transition-colors active:scale-90 ${
                  shuffle ? 'text-accent' : 'text-white/45 hover:text-white'
                }`}
              >
                <Shuffle size={20} />
              </button>
              <button
                type="button"
                aria-label="Предыдущий"
                onClick={() => usePlayer.getState().prev()}
                className="grid h-14 w-14 place-items-center rounded-full text-white transition-transform active:scale-90"
              >
                <SkipBack size={30} fill="currentColor" />
              </button>
              <motion.button
                type="button"
                aria-label={playing ? 'Пауза' : 'Играть'}
                whileTap={{ scale: 0.9 }}
                onClick={() => usePlayer.getState().togglePlay()}
                className="grid h-[70px] w-[70px] place-items-center rounded-full bg-accent text-black shadow-accent/40 shadow-2xl"
              >
                {resolvingFull ? (
                  <Loader2 size={28} className="animate-spin text-black" />
                ) : playing ? (
                  <Pause size={30} fill="currentColor" />
                ) : (
                  <Play size={30} fill="currentColor" className="ml-1" />
                )}
              </motion.button>
              <button
                type="button"
                aria-label="Следующий"
                onClick={() => usePlayer.getState().next()}
                className="grid h-14 w-14 place-items-center rounded-full text-white transition-transform active:scale-90"
              >
                <SkipForward size={30} fill="currentColor" />
              </button>
              <button
                type="button"
                aria-label="Повтор"
                onClick={() => usePlayer.getState().cycleRepeat()}
                className={`grid h-12 w-12 place-items-center rounded-full transition-colors active:scale-90 ${
                  repeat !== 'off' ? 'text-accent' : 'text-white/45 hover:text-white'
                }`}
              >
                {repeat === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
              </button>
            </div>

            {/* Volume */}
            <div
              className="flex items-center gap-3 px-5 pb-5 pt-2.5"
              style={{ marginBottom: 'calc(env(safe-area-inset-bottom) + 6px)' }}
            >
              <button
                type="button"
                aria-label="Звук"
                onClick={() => usePlayer.getState().setVolume(volume > 0 ? 0 : 0.9)}
                className="text-white/45 transition-colors hover:text-white"
              >
                {volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
              </button>
              <Slider
                thin
                value={volume}
                max={1}
                onChange={(v) => usePlayer.getState().setVolume(v)}
                ariaLabel="Громкость"
              />
              <span className="w-8 text-right text-[11px] tabular-nums text-white/40">
                {Math.round(volume * 100)}%
              </span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
