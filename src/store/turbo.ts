'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { regionFromDevice, type RegionVerdict } from '@/lib/region';

export type TurboState = {
  /** Server tunnel («встроенный ВПН») enabled — all media routed through our server */
  enabled: boolean;
  /** User has interacted with the shield button at least once (hides the pointing arrow) */
  acknowledged: boolean;
  /** Detected region */
  country: string | null;
  countryLabel: string;
  restricted: boolean;
  detectionSource: RegionVerdict['source'];
  /** Optional email the user provided to improve region detection */
  email: string;
  detected: boolean;
  showModal: boolean;
  setEnabled: (v: boolean) => void;
  toggle: () => void;
  acknowledge: () => void;
  setShowModal: (v: boolean) => void;
  applyVerdict: (v: RegionVerdict, opts?: { autoEnable?: boolean }) => void;
  setEmail: (email: string) => Promise<void>;
  detect: () => Promise<void>;
};

export const useTurbo = create<TurboState>()(
  persist(
    (set, get) => ({
      enabled: false,
      acknowledged: false,
      country: null,
      countryLabel: 'Не определено',
      restricted: false,
      detectionSource: 'unknown',
      email: '',
      detected: false,
      showModal: false,

      setEnabled: (v) => set({ enabled: v }),
      toggle: () => set((s) => ({ enabled: !s.enabled })),
      acknowledge: () => set({ acknowledged: true }),
      setShowModal: (v) => set({ showModal: v }),

      applyVerdict: (v, opts) =>
        set((s) => ({
          country: v.country ?? s.country,
          countryLabel: v.label,
          restricted: v.restricted || s.restricted,
          detectionSource: v.source,
          detected: true,
          // Auto-enable the tunnel for restricted regions the first time we detect them
          enabled: opts?.autoEnable && v.restricted && !s.acknowledged ? true : s.enabled,
        })),

      setEmail: async (email) => {
        set({ email });
        const trimmed = email.trim();
        if (!trimmed.includes('@')) return;
        try {
          const res = await fetch('/api/geo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: trimmed }),
          });
          if (!res.ok) return;
          const verdict = (await res.json()) as RegionVerdict;
          get().applyVerdict(verdict, { autoEnable: true });
        } catch {
          /* offline — manual toggle still available */
        }
      },

      detect: async () => {
        // 1. Instant local signal (timezone / locale) — works even when the network is filtered
        const local = regionFromDevice();
        if (local.restricted) {
          get().applyVerdict(local, { autoEnable: true });
        }

        // 2. Authoritative server-side IP geo check
        try {
          const email = get().email.trim();
          const url = email.includes('@') ? `/api/geo?email=${encodeURIComponent(email)}` : '/api/geo';
          const res = await fetch(url, { cache: 'no-store' });
          if (!res.ok) return;
          const verdict = (await res.json()) as RegionVerdict;
          if (verdict.country || verdict.restricted) {
            get().applyVerdict(verdict, { autoEnable: true });
          } else if (!local.restricted) {
            set({ detected: true });
          }
        } catch {
          set({ detected: true });
        }
      },
    }),
    {
      name: 'pulse-turbo-v1',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        enabled: s.enabled,
        acknowledged: s.acknowledged,
        country: s.country,
        countryLabel: s.countryLabel,
        restricted: s.restricted,
        email: s.email,
      }),
    }
  )
);

/** Non-reactive helper usable inside plain functions / effects. */
export function isTunnelEnabled(): boolean {
  return useTurbo.getState().enabled;
}
