'use client';
import { rememberStreams } from '@/lib/playback';
import { clientTimeout } from '@/lib/client-timeout';
import { useState, useRef, useEffect } from 'react';
import { useMounted } from '@/lib/hooks';
import { useLibrary } from '@/store/app';
import { inspectDuration, saveLocalFile } from '@/lib/local-music';
import { sameRecording, matchAlbumFile } from '@/lib/studio';
import type { Track } from '@/lib/types';
import { TrackRow } from './track-row';
import { CollectionPlayButtons } from './collection-play-buttons';

export function AlbumMusic({ tracks }: { tracks: Track[] }) {
  const downloads = useLibrary((s) => s.downloads);
  const mounted = useMounted();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const artist = tracks[0]?.artist;
  const [results, setResults] = useState<{ artist: string; tracks: Track[] }>();
  useEffect(() => {
    if (!artist || !tracks.some((t) => !t.isFullAudio && !t.directAudioUrl)) return;
    const controller = new AbortController();
    const refresh = async () => {
      if (!navigator.onLine || controller.signal.aborted) return;
      try {
        const response = await fetch('/api/listen?artist=' + encodeURIComponent(artist), {
          signal: clientTimeout(4800, controller.signal),
        });
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted || !Array.isArray(data.tracks)) return;
        rememberStreams(data.streams ?? {});
        setResults({ artist, tracks: data.tracks });
      } catch {
        /* Per-track lookup remains available. */
      }
    };
    void refresh();
    window.addEventListener('online', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('online', refresh);
    };
  }, [artist, tracks]);
  const local = mounted ? Object.values(downloads) : [];
  const linked = tracks.map((t) => {
    if (!mounted || downloads[t.id]) return t;
    const hits = local.filter((d) => !d.track.isLive && sameRecording(t, d.track));
    if (hits.length === 1) return { ...t, id: hits[0].track.id, isFullAudio: true };
    if (t.isFullAudio || t.directAudioUrl || !results || results.artist !== artist) return t;
    const item = results.tracks.find(
      (candidate) => candidate.source === 'audius' && candidate.isFullAudio && sameRecording(t, candidate),
    );
    return item ? { ...t, audioId: item.id, isFullAudio: true, downloadable: item.downloadable } : t;
  });
  async function attach(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true);
    let count = 0;
    for (const [pos, file] of files.entries()) {
      setStatus('Проверка файлов · ' + (pos + 1) + ' / ' + files.length);
      try {
        const candidate = matchAlbumFile(file.name, await inspectDuration(file), tracks);
        if (!candidate || useLibrary.getState().downloads[candidate.id]) continue;
        await saveLocalFile(file, candidate);
        count++;
      } catch {
        continue;
      }
    }
    setStatus(
      'Добавлено ' + count + ' из ' + files.length + '. Повторы и файлы без точного совпадения пропущены.',
    );
    setBusy(false);
  }
  return (
    <>
      <section className="mt-4 flex flex-col items-center gap-3 text-center">
        <CollectionPlayButtons tracks={linked} />
        <input
          type="file"
          hidden
          ref={input}
          multiple
          accept="audio/*,.mp3,.flac,.wav,.m4a"
          onChange={(e) => {
            void attach(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={busy}
          className="text-sm text-accent py-1"
          onClick={() => input.current?.click()}
        >
          Добавить файлы альбома с устройства
        </button>
        <p role="status" className="text-xs text-white/55 max-w-md">
          {status ||
            'Собственные файлы остаются на устройстве. Совпадения проверяются по названию и длительности.'}
        </p>
      </section>
      <section className="pt-6 -mx-2">
        {linked.map((t, i) => (
          <TrackRow key={t.id} track={t} queue={linked} index={i} showIndex={i + 1} />
        ))}
      </section>
    </>
  );
}
