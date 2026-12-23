'use client';

import { BottomNav } from './bottom-nav';
import { MiniPlayer } from './mini-player';

export function PlayerDock() {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[1080px] player-dock">
      <MiniPlayer />
      <div className="pointer-events-auto">
        <BottomNav />
      </div>
    </div>
  );
}
