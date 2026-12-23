'use client';

import { fitsDuration } from './studio';
import { inspectDuration } from './local-music';
import { idbGetTrack, idbPutTrack } from './idb';
import { sanitizeFilename } from './format';
import { toSsYoutubeUrl } from './ss-youtube';
import { useLibrary, usePlayer } from '@/store/app';
import type { Track } from './types';

let clearNoticeTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleClearNotice(ms = 4500) {
  if (clearNoticeTimer) clearTimeout(clearNoticeTimer);
  clearNoticeTimer = setTimeout(() => {
    const cur = usePlayer.getState().dlNotice;
    if (cur && (cur.stage === 'done' || cur.stage === 'error')) {
      usePlayer.getState().setDlNotice(null);
    }
  }, ms);
}

/**
 * Automatically converts the track's YouTube source via `ss` (`ssyoutube.com/watch?v=...`)
 * on our server and downloads the FULL-LENGTH studio audio directly INTO our app
 * (`IndexedDB` -> «Моя музыка → Скачанные») without opening any external browser link.
 */
export async function saveTrackOffline(track: Track): Promise<boolean> {
  if ((track.source === 'audius' || track.audioId || track.licensed) && !track.downloadable) return false;
  const player = usePlayer.getState();
  const library = useLibrary.getState();

  if (clearNoticeTimer) clearTimeout(clearNoticeTimer);
  player.clearDlError(track.id);
  player.setDlProgress(track.id, 0.04);

  const initialSsUrl = track.youtubeId ? (toSsYoutubeUrl(track.youtubeId) ?? undefined) : undefined;
  player.setDlNotice({
    trackId: track.id,
    trackTitle: track.title,
    artist: track.artist,
    ssUrl: initialSsUrl,
    stage: 'converting',
    progress: 0.04,
  });

  try {
    const qs = new URLSearchParams({
      id: track.audioId || track.id,
      artist: track.artist,
      title: track.title,
      duration: String(track.duration || 0),
      ...(track.isrc ? { isrc: track.isrc } : {}),
    });

    const res = await fetch(`/api/ss-download?${qs.toString()}`);
    if (!res.ok || !res.body) {
      let errMsg = 'Аудиофайл временно недоступен';
      try {
        const j = (await res.json()) as { error?: string };
        if (j?.error) errMsg = j.error;
      } catch {
        /* ignore */
      }
      throw new Error(errMsg);
    }

    const ct = res.headers.get('content-type') ?? 'audio/mp4';
    if (ct.includes('application/json')) {
      throw new Error('Не удалось получить аудиопоток');
    }

    const headerSsUrl = res.headers.get('x-ss-url') || initialSsUrl;
    const headerYtId = res.headers.get('x-youtube-id') || track.youtubeId;
    const total = Number(res.headers.get('content-length')) || 0;

    usePlayer.getState().setDlProgress(track.id, 0.1);
    usePlayer.getState().setDlNotice({
      trackId: track.id,
      trackTitle: track.title,
      artist: track.artist,
      ssUrl: headerSsUrl,
      stage: 'downloading',
      progress: 0.1,
      loadedBytes: 0,
      totalBytes: total,
    });

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        const pct = total > 0 ? Math.min(Math.max(loaded / total, 0.1), 0.99) : 0.65;
        usePlayer.getState().setDlProgress(track.id, pct);
        usePlayer.getState().setDlNotice({
          trackId: track.id,
          trackTitle: track.title,
          artist: track.artist,
          ssUrl: headerSsUrl,
          stage: 'downloading',
          progress: pct,
          loadedBytes: loaded,
          totalBytes: total || loaded,
        });
      }
    }

    const blob = new Blob(chunks as BlobPart[], { type: ct });
    if (blob.size < 200_000) {
      throw new Error('Скачанный файл слишком мал или повреждён');
    }

    if (total && total !== blob.size) throw new Error('Неполная загрузка');
    if (track.duration && !fitsDuration(await inspectDuration(blob), track.duration))
      throw new Error('Неполная версия трека');
    const enrichedTrack: Track = {
      ...track,
      isFullAudio: true,
      ...(headerYtId ? { youtubeId: headerYtId } : {}),
    };

    await idbPutTrack(track.id, blob);
    library.addDownload({ track: enrichedTrack, size: blob.size, savedAt: Date.now() });
    usePlayer.getState().updateTrackInQueue(track.id, {
      isFullAudio: true,
      ...(headerYtId ? { youtubeId: headerYtId } : {}),
    });

    usePlayer.getState().setDlProgress(track.id, 1);
    usePlayer.getState().setDlNotice({
      trackId: track.id,
      trackTitle: track.title,
      artist: track.artist,
      ssUrl: headerSsUrl,
      stage: 'done',
      progress: 1,
      loadedBytes: blob.size,
      totalBytes: blob.size,
      message: 'Сохранено в «Моя музыка → Скачанные»',
    });

    setTimeout(() => usePlayer.getState().clearDlProgress(track.id), 600);
    scheduleClearNotice(4800);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ошибка скачивания';
    usePlayer.getState().clearDlProgress(track.id);
    usePlayer.getState().setDlError(track.id, msg);
    usePlayer.getState().setDlNotice({
      trackId: track.id,
      trackTitle: track.title,
      artist: track.artist,
      ssUrl: initialSsUrl,
      stage: 'error',
      progress: 0,
      message: msg,
    });
    scheduleClearNotice(5500);
    return false;
  }
}

/**
 * Downloads ANY YouTube URL (automatically prepending `ss` -> `ssyoutube.com/watch?v=...`)
 * directly INTO our app's cloud library (`Свои MP3`) AND offline storage (`Скачанные`).
 */
export async function downloadYoutubeLinkToApp(
  urlOrQuery: string,
  opts?: { title?: string; artist?: string },
): Promise<Track | null> {
  const trimmed = urlOrQuery.trim();
  if (!trimmed) return null;

  const autoSs = toSsYoutubeUrl(trimmed);
  const tempId = `ss_${Date.now()}`;
  if (clearNoticeTimer) clearTimeout(clearNoticeTimer);

  usePlayer.getState().setDlNotice({
    trackId: tempId,
    trackTitle: opts?.title || 'Трек с YouTube',
    artist: opts?.artist || 'Авто-конвертация ssyoutube',
    ssUrl: autoSs ?? undefined,
    stage: 'converting',
    progress: 0.12,
  });

  try {
    const deviceId = useLibrary.getState().ensureDeviceId();
    const res = await fetch('/api/ss-download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: autoSs ?? trimmed,
        title: opts?.title,
        artist: opts?.artist,
        deviceId,
      }),
    });

    const data = (await res.json()) as {
      ok?: boolean;
      track?: Track;
      ssUrl?: string;
      error?: string;
    };

    if (!res.ok || !data.track) {
      throw new Error(data.error ?? 'Не удалось скачать трек с YouTube');
    }

    // Also save into local IndexedDB offline storage so it works 100% without internet!
    if (!(await saveTrackOffline(data.track))) return null;
    return data.track;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ошибка скачивания с YouTube';
    usePlayer.getState().setDlNotice({
      trackId: tempId,
      trackTitle: opts?.title || 'Скачивание с YouTube',
      artist: 'Ошибка',
      ssUrl: autoSs ?? undefined,
      stage: 'error',
      progress: 0,
      message: msg,
    });
    scheduleClearNotice(5500);
    return null;
  }
}

/**
 * Saves track into our app first (if not already downloaded) and exports from in-memory Blob.
 * NEVER navigates to an external HTTP URL (prevents mobile PWA from opening browser links!).
 */
export async function saveTrackAsFile(track: Track): Promise<void> {
  const existing = await idbGetTrack(track.id).catch(() => undefined);
  if (!existing) {
    const ok = await saveTrackOffline(track);
    if (!ok) return;
  }
  await exportOfflineTrack(track);
}

/** Export an already-offline full blob as a file with matching .m4a / .mp3 extension via local blob: URL. */
export async function exportOfflineTrack(track: Track): Promise<boolean> {
  const blob = await idbGetTrack(track.id).catch(() => undefined);
  if (!blob) return false;
  const ext =
    blob instanceof File
      ? blob.name.split('.').pop() || 'mp3'
      : blob.type.includes('mp4') || blob.type.includes('m4a')
        ? 'm4a'
        : 'mp3';
  const filename = `${sanitizeFilename(`${track.artist} - ${track.title}`) || 'pulse-track'}.${ext}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
  return true;
}
