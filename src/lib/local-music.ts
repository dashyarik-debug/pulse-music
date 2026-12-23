import { idbPutTrack } from './idb';
import { useLibrary } from '@/store/app';
import { fitsDuration } from './studio';
import type { Track } from './types';

export function inspectDuration(blob: Blob): Promise<number> {
  const audio = new Audio();
  const url = URL.createObjectURL(blob);
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Нет данных о длине записи')), 8500);
    audio.onloadedmetadata = () => {
      clearTimeout(timer);
      if (Number.isFinite(audio.duration) && audio.duration > 0) resolve(audio.duration);
      else reject(new Error('Неизвестная длительность'));
    };
    audio.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Неподдерживаемый аудиофайл'));
    };
    audio.preload = 'metadata';
    audio.src = url;
  }).finally(() => {
    audio.removeAttribute('src');
    URL.revokeObjectURL(url);
  });
}

export async function saveLocalFile(file: File, linked?: Track) {
  const seconds = await inspectDuration(file);
  if (linked?.duration && !fitsDuration(seconds, linked.duration))
    throw new Error('Длительность отличается от оригинала');
  const parts = file.name.replace(/\.[^.]+$/, '').split(/\s+[-–—]\s+/);
  const artist = parts.length > 1 ? parts.shift()! : 'На устройстве';
  const track: Track = linked
    ? { ...linked, isFullAudio: true }
    : {
        id: 'local_' + crypto.randomUUID(),
        title: parts.join(' — '),
        artist,
        duration: Math.round(seconds),
        source: 'upload',
        isFullAudio: true,
      };
  await idbPutTrack(track.id, file);
  useLibrary.getState().addDownload({ track, size: file.size, savedAt: Date.now() });
  return track;
}
