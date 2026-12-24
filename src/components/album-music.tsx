'use client';
import { useState, useRef } from 'react';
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
  const local = mounted ? Object.values(downloads) : [];
  const linked = tracks.map((t) => {
    if (!mounted || downloads[t.id]) return t;
    const hits = local.filter((d) => !d.track.isLive && sameRecording(t, d.track));
    return hits.length === 1 ? { ...t, id: hits[0].track.id, isFullAudio: true } : t;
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
