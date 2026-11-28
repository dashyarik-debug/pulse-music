'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export type ThemePreset = {
  id: string;
  label: string;
  /** Accent color (any valid CSS color) */
  accent: string;
  /** Text rendered on top of accent-filled buttons */
  onAccent: string;
  /** Soft gradient hint for backgrounds */
  glow: string;
};

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'lime', label: 'Лайм', accent: '#d4ff3f', onAccent: '#000000', glow: 'rgba(212,255,63,0.12)' },
  { id: 'violet', label: 'Фиолетовый', accent: '#a78bfa', onAccent: '#000000', glow: 'rgba(139,92,246,0.16)' },
  { id: 'sky', label: 'Голубой', accent: '#7dd3fc', onAccent: '#00121a', glow: 'rgba(125,211,252,0.15)' },
  { id: 'rose', label: 'Розовый', accent: '#fb7185', onAccent: '#000000', glow: 'rgba(251,113,133,0.14)' },
  { id: 'amber', label: 'Янтарь', accent: '#fbbf24', onAccent: '#1a1100', glow: 'rgba(251,191,36,0.18)' },
  { id: 'teal', label: 'Бирюза', accent: '#2dd4bf', onAccent: '#000000', glow: 'rgba(45,212,191,0.14)' },
  { id: 'indigo', label: 'Индиго', accent: '#818cf8', onAccent: '#000000', glow: 'rgba(99,102,241,0.16)' },
  { id: 'mono', label: 'Монохром', accent: '#e4e4e7', onAccent: '#0a0a0c', glow: 'rgba(228,228,231,0.10)' },
];

export const DEFAULT_THEME_ID = 'sky';

type ThemeState = {
  themeId: string;
  applyTheme: (id: string) => void;
  /** Push the accent into CSS custom properties (call once on mount). */
  syncToDOM: () => void;
  current: () => ThemePreset;
};

function presetById(id: string): ThemePreset {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS.find((p) => p.id === DEFAULT_THEME_ID) ?? THEME_PRESETS[0];
}

export const useTheme = create<ThemeState>()(
  persist(
    (set, get) => ({
      themeId: 'sky',
      applyTheme: (id) => {
        set({ themeId: id });
        pushToDOM(presetById(id));
      },
      syncToDOM: () => pushToDOM(presetById(get().themeId)),
      current: () => presetById(get().themeId),
    }),
    {
      name: 'pulse-theme-v1',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ themeId: s.themeId }),
    }
  )
);

function pushToDOM(p: ThemePreset) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--color-accent', p.accent);
  root.style.setProperty('--color-on-accent', p.onAccent);
  root.style.setProperty('--color-accent-glow', p.glow);
  root.style.setProperty('--theme-color', p.accent);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', '#050508');
}
