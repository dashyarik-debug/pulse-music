'use client';

import { create } from 'zustand';

export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

type InstallState = {
  promptEvent: BeforeInstallPromptEvent | null;
  standalone: boolean;
  installedJustNow: boolean;
  setPromptEvent: (e: BeforeInstallPromptEvent | null) => void;
  setStandalone: (v: boolean) => void;
  markInstalled: () => void;
};

export const useInstall = create<InstallState>()((set) => ({
  promptEvent: null,
  standalone: false,
  installedJustNow: false,
  setPromptEvent: (e) => set({ promptEvent: e }),
  setStandalone: (v) => set({ standalone: v }),
  markInstalled: () => set({ promptEvent: null, standalone: true, installedJustNow: true }),
}));
