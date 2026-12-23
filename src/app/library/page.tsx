'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CloudOff,
  FileAudio,
  FileDown,
  Heart,
  Link2,
  Loader2,
  Music2,
  Play,
  Search,
  Shuffle,
  Trash2,
  Upload,
} from 'lucide-react';
import { useLibrary, usePlayer } from '@/store/app';
import { useMounted } from '@/lib/hooks';
import { formatBytes } from '@/lib/format';
import { saveLocalFile } from '@/lib/local-music';
import { idbDeleteTrack } from '@/lib/idb';
import { exportOfflineTrack, saveTrackAsFile } from '@/lib/download';
import { ArtImage } from '@/components/art-image';
import { TrackRow } from '@/components/track-row';
import { YoutubeSsDownloader } from '@/components/youtube-ss-downloader';
import type { Track } from '@/lib/types';

type Tab = 'likes' | 'uploads' | 'downloads';

function LibraryInner() {
  const mounted = useMounted();
  const searchParams = useSearchParams();
  const initialTab = (searchParams.get('tab') as Tab) || 'likes';

  const tab: Tab = initialTab === 'uploads' || initialTab === 'downloads' ? initialTab : 'likes';
  const setTab = (name: Tab) => window.history.replaceState(null, '', '/library?tab=' + name);
  const likes = useLibrary((s) => s.likes);
  const downloads = useLibrary((s) => s.downloads);
  const removeDownload = useLibrary((s) => s.removeDownload);

  // Uploaded tracks state (PostgreSQL)
  const [uploadedTracks, setUploadedTracks] = useState<Track[]>([]);
  const [loadingUploads, setLoadingUploads] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [urlImportOpen, setUrlImportOpen] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importTitle, setImportTitle] = useState('');
  const [importArtist, setImportArtist] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshUploads = async () => {
    try {
      const res = await fetch('/api/uploads');
      const data = (await res.json()) as { tracks?: Track[] };
      setUploadedTracks(data.tracks ?? []);
    } catch {
      /* ignore */
    } finally {
      setLoadingUploads(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(refreshUploads, 0);
    return () => clearTimeout(timer);
  }, []);

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setUploading(true);
    setUploadStatus(`Загрузка файлов (0/${files.length})…`);
    const deviceId = useLibrary.getState().ensureDeviceId();

    let okCount = 0,
      localCount = 0;
    const selected = Array.from(files);
    for (let i = 0; i < selected.length; i++) {
      const file = selected[i];
      setUploadStatus(`Загрузка (${i + 1}/${selected.length}): ${file.name}`);
      try {
        const form = new FormData();
        form.set('file', file);
        form.set('deviceId', deviceId);
        const res =
          process.env.NEXT_PUBLIC_CLOUD_UPLOADS === '1' && navigator.onLine && file.size < 4_000_000
            ? await fetch('/api/uploads', { method: 'POST', body: form }).catch(() => null)
            : null;
        if (!res?.ok) {
          await saveLocalFile(file);
          localCount++;
        }
        okCount++;
      } catch {
        /* continue */
      }
    }

    if (okCount > localCount) void refreshUploads();
    setUploading(false);
    if (localCount) setTab('downloads');
    setUploadStatus(okCount > 0 ? `Готово! Загружено треков: ${okCount}` : 'Не удалось загрузить файл');
    setTimeout(() => setUploadStatus(null), 3500);
  };

  const handleUrlImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setUploading(true);
    setUploadStatus('Добавление трека по ссылке…');
    try {
      const res = await fetch('/api/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioUrl: importUrl.trim(),
          title: importTitle.trim() || undefined,
          artist: importArtist.trim() || undefined,
          deviceId: useLibrary.getState().ensureDeviceId(),
        }),
      });
      if (res.ok) {
        setImportUrl('');
        setImportTitle('');
        setImportArtist('');
        setUrlImportOpen(false);
        await refreshUploads();
        setUploadStatus('Трек успешно добавлен!');
      } else {
        const err = (await res.json()) as { error?: string };
        setUploadStatus(err.error ?? 'Ошибка импорта');
      }
    } catch {
      setUploadStatus('Ошибка сети');
    } finally {
      setUploading(false);
      setTimeout(() => setUploadStatus(null), 3500);
    }
  };

  const handleDeleteUpload = async (trackId: string) => {
    await fetch(`/api/uploads?id=${encodeURIComponent(trackId)}`, { method: 'DELETE' }).catch(() => {});
    setUploadedTracks((prev) => prev.filter((t) => t.id !== trackId));
  };

  const likedTracks = useMemo(
    () =>
      Object.values(likes)
        .sort((a, b) => b.likedAt - a.likedAt)
        .map((e) => e.track),
    [likes],
  );
  const downloadedTracks = useMemo(
    () => Object.values(downloads).sort((a, b) => b.savedAt - a.savedAt),
    [downloads],
  );
  const totalBytes = downloadedTracks.reduce((sum, d) => sum + d.size, 0);

  if (!mounted) {
    return (
      <div className="px-4 pt-24">
        <div className="h-8 w-48 animate-pulse rounded-full bg-white/[0.07]" />
        <div className="mt-6 h-12 animate-pulse rounded-2xl bg-white/[0.05]" />
      </div>
    );
  }

  const playAll = (tracks: Track[], shuffle = false) => {
    if (tracks.length) usePlayer.getState().playTracks(tracks, 0, { shuffle });
  };

  return (
    <div className="px-4">
      <header
        className="sticky top-0 z-30 -mx-4 bg-[#08080d]/85 px-4 pb-3 backdrop-blur-xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}
      >
        <h1 className="font-display text-[25px] font-bold leading-tight tracking-tight text-white">
          Моя музыка
        </h1>

        {/* 3 Tabs */}
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-2xl border border-white/10 bg-white/[0.04] p-1">
          {(
            [
              { id: 'likes', label: `Лайки · ${likedTracks.length}` },
              { id: 'downloads', label: `Скачанные · ${downloadedTracks.length}` },
              { id: 'uploads', label: `Свои MP3 · ${uploadedTracks.length}` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`relative rounded-xl py-2.5 text-[12px] font-bold transition-colors ${
                tab === t.id ? 'text-black' : 'text-white/50 hover:text-white/80'
              }`}
            >
              {tab === t.id && (
                <motion.span
                  layoutId="lib-tab"
                  className="absolute inset-0 rounded-xl bg-accent"
                  transition={{ type: 'spring', stiffness: 480, damping: 38 }}
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          ))}
        </div>
      </header>

      <AnimatePresence mode="wait">
        {tab === 'likes' ? (
          <motion.div
            key="likes"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
          >
            {likedTracks.length === 0 ? (
              <EmptyState
                icon={<Heart size={30} className="text-white/25" />}
                title="Пока пусто"
                text="Ставь лайки любым оригинальным трекам или радиостанциям — они появятся здесь."
                cta={
                  <Link
                    href="/search"
                    className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-black transition-transform active:scale-95"
                  >
                    <Search size={15} /> Найти музыку
                  </Link>
                }
              />
            ) : (
              <>
                <div className="relative mt-4 overflow-hidden rounded-3xl border border-white/10">
                  <div className="grid grid-cols-4">
                    {likedTracks.slice(0, 4).map((t) => (
                      <ArtImage key={t.id} track={t} className="aspect-square w-full" />
                    ))}
                  </div>
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/10" />
                  <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-5">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.3em] text-accent">
                        Коллекция
                      </p>
                      <p className="font-display text-xl font-black leading-tight text-white">
                        Понравившиеся
                      </p>
                      <p className="mt-1 text-xs font-medium text-white/55">{likedTracks.length} трек(ов)</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Перемешать"
                        onClick={() => playAll(likedTracks, true)}
                        className="grid h-12 w-12 place-items-center rounded-full border border-white/20 bg-white/10 text-white backdrop-blur transition-transform active:scale-90"
                      >
                        <Shuffle size={17} />
                      </button>
                      <button
                        type="button"
                        aria-label="Слушать всё"
                        onClick={() => playAll(likedTracks)}
                        className="grid h-14 w-14 place-items-center rounded-full bg-accent text-black shadow-xl shadow-accent/25 transition-transform active:scale-90"
                      >
                        <Play size={22} fill="currentColor" className="ml-0.5" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="-mx-2 pb-6 pt-2">
                  {likedTracks.map((t, i) => (
                    <TrackRow key={t.id} track={t} queue={likedTracks} index={i} />
                  ))}
                </div>
              </>
            )}
          </motion.div>
        ) : tab === 'uploads' ? (
          <motion.div
            key="uploads"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="pt-4"
          >
            {/* Upload card */}
            <div className="rounded-3xl border border-accent/25 bg-gradient-to-br from-accent/[0.1] via-white/[0.03] to-transparent p-5">
              <div className="flex items-start gap-3.5">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent text-black">
                  <Upload size={20} strokeWidth={2.5} />
                </span>
                <div>
                  <h2 className="text-base font-extrabold text-white">Загрузи любые свои MP3 / FLAC / M4A</h2>
                  <p className="mt-1 text-xs leading-relaxed text-white/55">
                    {process.env.NEXT_PUBLIC_CLOUD_UPLOADS === '1'
                      ? 'Файлы до 4 МБ могут быть видны другим пользователям.'
                      : 'Музыка останется на этом устройстве в разделе «Скачанные». Для поиска по исполнителю назови файл «Артист — Трек.mp3».'}
                  </p>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="audio/*,.mp3,.m4a,.flac,.wav,.ogg,.aac"
                className="hidden"
                onChange={(e) => {
                  void handleFilesSelected(e.target.files);
                  e.currentTarget.value = '';
                }}
              />

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-accent px-4 py-3 text-xs font-black text-black transition-transform active:scale-[0.98] disabled:opacity-50"
                >
                  {uploading ? <Loader2 size={15} className="animate-spin" /> : <FileAudio size={16} />}
                  Выбрать файлы с телефона
                </button>
                <button
                  type="button"
                  onClick={() => setUrlImportOpen((v) => !v)}
                  className="flex items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-white/[0.05] px-3.5 py-3 text-xs font-bold text-white/80 hover:text-white"
                >
                  <Link2 size={15} className="text-accent" /> По ссылке
                </button>
              </div>

              {urlImportOpen && (
                <form onSubmit={handleUrlImport} className="mt-3 space-y-2 rounded-2xl bg-black/40 p-3">
                  <input
                    value={importUrl}
                    onChange={(e) => setImportUrl(e.target.value)}
                    placeholder="Прямая ссылка на .mp3 / .m4a файл…"
                    className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white outline-none focus:border-accent"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={importArtist}
                      onChange={(e) => setImportArtist(e.target.value)}
                      placeholder="Исполнитель"
                      className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white outline-none focus:border-accent"
                    />
                    <input
                      value={importTitle}
                      onChange={(e) => setImportTitle(e.target.value)}
                      placeholder="Название трека"
                      className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white outline-none focus:border-accent"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={uploading || !importUrl.trim()}
                    className="w-full rounded-xl bg-accent py-2 text-xs font-black text-black disabled:opacity-40"
                  >
                    Добавить в фонотеку
                  </button>
                </form>
              )}

              {uploadStatus && <p className="mt-3 text-xs font-semibold text-accent">{uploadStatus}</p>}
            </div>

            {uploadedTracks.length > 0 && (
              <div className="pt-4">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-white/45">
                    Твои треки ({uploadedTracks.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => playAll(uploadedTracks)}
                    className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-accent"
                  >
                    <Play size={12} fill="currentColor" /> Слушать всё
                  </button>
                </div>
                <div className="-mx-2 pb-6">
                  {uploadedTracks.map((t, i) => (
                    <TrackRow
                      key={t.id}
                      track={t}
                      queue={uploadedTracks}
                      index={i}
                      trailing={
                        <div className="flex items-center">
                          <button
                            type="button"
                            aria-label="Скачать файл"
                            onClick={() => saveTrackAsFile(t)}
                            className="grid place-items-center rounded-full p-2 text-white/40 hover:text-accent"
                          >
                            <FileDown size={17} />
                          </button>
                          <button
                            type="button"
                            aria-label="Удалить"
                            onClick={() => void handleDeleteUpload(t.id)}
                            className="grid place-items-center rounded-full p-2 text-white/40 hover:text-red-400"
                          >
                            <Trash2 size={17} />
                          </button>
                        </div>
                      }
                    />
                  ))}
                </div>
              </div>
            )}

            {!loadingUploads && uploadedTracks.length === 0 && (
              <p className="py-8 text-center text-xs text-white/40">
                Здесь появятся все загруженные тобой полные аудиофайлы.
              </p>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="downloads"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="pt-4"
          >
            <YoutubeSsDownloader onDownloaded={() => void refreshUploads()} />

            {downloadedTracks.length === 0 ? (
              <EmptyState
                icon={<CloudOff size={30} className="text-white/25" />}
                title="Нет офлайн-треков"
                text="Нажми значок загрузки у любого трека — он сохранится прямо в память телефона и будет играть без интернета."
                cta={
                  <Link
                    href="/"
                    className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-black transition-transform active:scale-95"
                  >
                    <Music2 size={15} /> К трекам
                  </Link>
                }
              />
            ) : (
              <>
                <div className="mt-4 flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
                  <p className="flex items-center gap-2 text-xs font-semibold text-white/50">
                    <CloudOff size={14} className="text-accent" />
                    Доступно без интернета
                  </p>
                  <p className="text-xs font-bold text-white/70">{formatBytes(totalBytes)}</p>
                </div>

                <div className="py-3">
                  <button
                    type="button"
                    onClick={() => playAll(downloadedTracks.map((d) => d.track))}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-accent py-3.5 text-sm font-bold text-black transition-transform active:scale-[0.98]"
                  >
                    <Play size={16} fill="currentColor" /> Слушать офлайн
                  </button>
                </div>

                <div className="-mx-2 pb-6">
                  {downloadedTracks.map(({ track }) => (
                    <TrackRow
                      key={track.id}
                      track={track}
                      queue={downloadedTracks.map((d) => d.track)}
                      trailing={
                        <div className="flex items-center">
                          <button
                            type="button"
                            aria-label="Сохранить файл на телефон"
                            onClick={() => void exportOfflineTrack(track)}
                            className="grid place-items-center rounded-full p-2 text-white/40 transition-colors hover:text-accent"
                          >
                            <FileDown size={17} />
                          </button>
                          <button
                            type="button"
                            aria-label="Удалить из скачанных"
                            onClick={() => {
                              void idbDeleteTrack(track.id).catch(() => {});
                              removeDownload(track.id);
                            }}
                            className="grid place-items-center rounded-full p-2 text-white/40 transition-colors hover:text-red-400"
                          >
                            <Trash2 size={17} />
                          </button>
                        </div>
                      }
                    />
                  ))}
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function LibraryPage() {
  return (
    <Suspense
      fallback={
        <div className="px-4 pt-24">
          <div className="h-8 w-48 animate-pulse rounded-full bg-white/[0.07]" />
        </div>
      }
    >
      <LibraryInner />
    </Suspense>
  );
}

function EmptyState({
  icon,
  title,
  text,
  cta,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  cta: React.ReactNode;
}) {
  return (
    <div className="mt-6 flex flex-col items-center gap-4 rounded-3xl border border-white/10 bg-white/[0.03] p-10 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-full bg-white/[0.05]">{icon}</div>
      <div>
        <p className="text-base font-bold text-white">{title}</p>
        <p className="mx-auto mt-1.5 max-w-[280px] text-sm leading-relaxed text-white/45">{text}</p>
      </div>
      {cta}
    </div>
  );
}
