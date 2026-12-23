'use client';

import { useState } from 'react';
import { AudioLines } from 'lucide-react';
import { tunnelImageUrl } from '@/lib/region';
import { useTurbo } from '@/store/turbo';
import type { Track } from '@/lib/types';

function hueFromId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

export function ArtImage({
  track,
  className = '',
  preferLarge = false,
}: {
  track: Pick<Track, 'id' | 'title' | 'artwork' | 'artworkLarge'>;
  className?: string;
  preferLarge?: boolean;
}) {
  const [broken, setBroken] = useState<string>();
  const tunnelOn = useTurbo((s) => s.enabled);
  const rawSrc = preferLarge ? (track.artworkLarge ?? track.artwork) : (track.artwork ?? track.artworkLarge);
  // Try the preferred source, then the alternate URL once.
  const primary = tunnelOn ? tunnelImageUrl(rawSrc) : rawSrc;
  const fallback = tunnelOn ? rawSrc : tunnelImageUrl(rawSrc);
  const [failedPrimary, markFailed] = useState<string>();
  const src = primary && primary === failedPrimary ? fallback : primary;

  if (!src || broken === src) {
    const hue = hueFromId(track.id);
    return (
      <div
        className={`flex items-center justify-center ${className}`}
        style={{ background: `linear-gradient(135deg, hsl(${hue} 45% 18%), hsl(${(hue + 60) % 360} 60% 8%))` }}
        aria-hidden
      >
        <AudioLines className="h-[35%] w-[35%] text-white/40" strokeWidth={1.5} />
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={track.title}
      loading={preferLarge ? 'eager' : 'lazy'}
      draggable={false}
      onError={() => {
        if (src === primary && fallback && fallback !== primary) markFailed(primary);
        else setBroken(src);
      }}
      className={`select-none object-cover ${className}`}
    />
  );
}
