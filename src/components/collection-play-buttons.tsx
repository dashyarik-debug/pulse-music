'use client';

import { checkCatalog, wantsLookup } from './catalog-check';
import { Play, Shuffle } from 'lucide-react';
import { useMounted } from '@/lib/hooks';
import { useLibrary } from '@/store/app';
import { ReleaseControls } from './release-controls';
import { releaseIds } from '@/lib/releases';
import { usePlayer } from '@/store/app';
import type { Track } from '@/lib/types';

export function CollectionPlayButtons({ tracks }: { tracks: Track[] }) {
  const saved = useLibrary((s) => s.downloads);
  const mounted = useMounted();
  if (!tracks.length) return null;
  const ready = tracks.filter((t) => t.isFullAudio || t.directAudioUrl || (mounted && saved[t.id]));
  const queue = ready.length ? ready : tracks;
  const hasReleases = tracks.some((t) => releaseIds(t).length);
  return (
    <div className="flex flex-wrap justify-center items-center gap-2.5">
      {(ready.length > 0 || !hasReleases) && (
        <>
          <button
            type="button"
            onClick={() =>
              wantsLookup(queue[0])
                ? void checkCatalog(queue[0], queue)
                : usePlayer.getState().playTracks(queue, 0)
            }
            className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-black text-black shadow-lg shadow-accent/25 transition-transform active:scale-95"
          >
            <Play size={16} fill="currentColor" /> {ready.length ? 'Аудио · ' + ready.length : 'Найти аудио'}
          </button>
          {ready.length > 0 && (
            <button
              type="button"
              aria-label="Перемешать"
              onClick={() => usePlayer.getState().playTracks(queue, 0, { shuffle: true })}
              className="grid h-10 w-10 place-items-center rounded-full border border-white/15 bg-white/[0.06] text-white/80 transition-transform active:scale-90"
            >
              <Shuffle size={16} />
            </button>
          )}
        </>
      )}
      <ReleaseControls tracks={tracks} />
    </div>
  );
}
