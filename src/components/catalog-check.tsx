'use client';
import { create } from 'zustand';
import { useEffect, useRef } from 'react';
import { query } from '@/lib/playback';
import { releaseIds } from '@/lib/releases';
import type { Track } from '@/lib/types';
import { useLibrary, usePlayer } from '@/store/app';
import { useTurbo } from '@/store/turbo';

type Check = { trackId: string; abort: AbortController; status: 'pending' | 'missing' | 'offline' | 'error' };
const useCheck = create<{ current: Check | null }>(() => ({ current: null }));
export function cancelCheck() {
  const { current } = useCheck.getState();
  if (!current) return;
  current.abort.abort();
  useCheck.setState({ current: null });
}

export function wantsLookup(track: Track) {
  return (
    /^(it|dz)_\d+$/.test(track.id) &&
    !track.isFullAudio &&
    !track.directAudioUrl &&
    !track.isLive &&
    !useLibrary.getState().downloads[track.id]
  );
}

// Do not replace a playing queue until a matching source has been found.
export async function checkCatalog(track: Track, queue: Track[]) {
  cancelCheck();
  const abort = new AbortController();
  const check: Check = { trackId: track.id, abort, status: 'pending' };
  const publish = (status: Check['status']) => {
    if (!abort.signal.aborted) useCheck.setState({ current: { ...check, status } });
  };
  publish('pending');
  const stop = usePlayer.subscribe((s, old) => {
    if (s.streamNonce !== old.streamNonce || s.playing !== old.playing || s.queue !== old.queue)
      cancelCheck();
  });
  const timer = setTimeout(() => abort.abort(), 6500);
  try {
    const params = query(track);
    params.set('warm', '1');
    const res = await fetch('/api/stream/' + track.id + '?' + params, {
      signal: abort.signal,
      cache: 'no-store',
      redirect: 'error',
    });
    if (res.status === 404) return publish('missing');
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (abort.signal.aborted) return;
    if (data.ok !== true) throw new Error();
    const selected = {
      ...track,
      isFullAudio: true,
      audioId: /^au_[a-z0-9]+$/i.test(data.audioId) ? data.audioId : undefined,
    };
    const ready = queue
      .filter(
        (t) =>
          t.id === track.id ||
          t.isFullAudio ||
          t.directAudioUrl ||
          t.isLive ||
          useLibrary.getState().downloads[t.id],
      )
      .map((t) => (t.id === track.id ? selected : t));
    const index = ready.findIndex((t) => t.id === track.id);
    cancelCheck();
    usePlayer.getState().playTracks(index < 0 ? [selected] : ready, Math.max(0, index));
  } catch {
    if (useCheck.getState().current?.abort === abort)
      useCheck.setState({ current: { ...check, status: navigator.onLine ? 'error' : 'offline' } });
  } finally {
    clearTimeout(timer);
    stop();
  }
}

export function CatalogCheck({ track, queue }: { track: Track; queue: Track[] }) {
  const current = useCheck((s) => (s.current?.trackId === track.id ? s.current : null));
  const tunnel = useTurbo((s) => s.enabled);
  const saved = useLibrary((s) => !!s.downloads[track.id]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (current && saved) cancelCheck();
    if (current) box.current?.scrollIntoView({ block: 'nearest' });
  }, [current, saved]);
  useEffect(
    () => () => {
      if (useCheck.getState().current?.trackId === track.id) cancelCheck();
    },
    [track.id],
  );
  if (!current || saved) return null;
  const id = !tunnel && releaseIds(track)[0];
  const pending = current.status === 'pending';
  const label = {
    pending: 'Ищем полную студийную запись…',
    missing: 'Полное аудио в Pulse не найдено.',
    offline: 'Нет подключения к интернету.',
    error: 'Не удалось проверить источник аудио.',
  }[current.status];
  return (
    <div ref={box} className="mx-2 mb-3 rounded-2xl bg-white/[0.06] px-4 py-3 text-sm scroll-mb-44">
      <div className="flex items-center justify-between gap-3">
        <p role="status" className="text-white/80">
          {label}
        </p>
        <button type="button" className="py-2 text-white/60" onClick={cancelCheck}>
          {pending ? 'Отменить' : 'Закрыть'}
        </button>
      </div>
      {!pending && (
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold">
          {id && (
            <a
              href={'https://www.youtube.com/watch?v=' + id}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => usePlayer.getState().setPlaying(false)}
              className="rounded-full bg-accent px-4 py-3 text-black"
            >
              Открыть в YouTube ↗
            </a>
          )}
          <button type="button" className="py-3 text-accent" onClick={() => void checkCatalog(track, queue)}>
            Проверить снова
          </button>
          <button
            type="button"
            className="py-3 text-white/70"
            onClick={() => {
              cancelCheck();
              usePlayer.getState().playTracks([track], 0, { details: label });
            }}
          >
            Другие источники
          </button>
        </div>
      )}
    </div>
  );
}
