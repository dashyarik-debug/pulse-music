'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Palette, X } from 'lucide-react';
import { THEME_PRESETS, useTheme } from '@/store/theme';

/**
 * Color theme picker — renders via React Portal directly into <body>
 * to guarantee it sits above ALL layers (player, nav, turbo shield, etc.)
 * and receives all touch events on every mobile browser/PWA/TWA.
 */
export function ThemePicker({ compact = false }: { compact?: boolean }) {
  const themeId = useTheme((s) => s.themeId);
  const applyTheme = useTheme((s) => s.applyTheme);
  const [open, setOpen] = useState(false);
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setPortalRoot(document.body);
  }, []);

  const modal = open && portalRoot
    ? createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 999999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0,0,0,0.85)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            padding: 16,
            touchAction: 'manipulation',
          }}
          onClick={() => setOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 360,
              background: '#14141d',
              borderRadius: 24,
              border: '1px solid rgba(255,255,255,0.1)',
              padding: 20,
              boxShadow: '0 25px 80px rgba(0,0,0,0.8)',
              touchAction: 'manipulation',
            }}
          >
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Palette size={18} style={{ color: 'var(--color-accent)' }} />
                <span style={{ color: '#fff', fontWeight: 800, fontSize: 16 }}>Цвет темы</span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{
                  width: 36,
                  height: 36,
                  display: 'grid',
                  placeItems: 'center',
                  borderRadius: '50%',
                  border: 'none',
                  background: 'rgba(255,255,255,0.06)',
                  color: 'rgba(255,255,255,0.5)',
                  cursor: 'pointer',
                  touchAction: 'manipulation',
                }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Color grid */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, 1fr)',
                gap: 16,
              }}
            >
              {THEME_PRESETS.map((p) => {
                const active = themeId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      applyTheme(p.id);
                      setOpen(false);
                    }}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 8,
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: 0,
                      touchAction: 'manipulation',
                    }}
                  >
                    <span
                      style={{
                        width: 52,
                        height: 52,
                        borderRadius: 16,
                        background: p.accent,
                        display: 'grid',
                        placeItems: 'center',
                        boxShadow: active
                          ? `0 0 0 3px #fff, 0 8px 24px ${p.glow}`
                          : `0 8px 24px ${p.glow}`,
                        transition: 'transform 0.15s',
                      }}
                    >
                      {active ? <Check size={22} strokeWidth={3} color="#000" /> : null}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: active ? '#fff' : 'rgba(255,255,255,0.4)',
                        textAlign: 'center',
                        lineHeight: 1.2,
                      }}
                    >
                      {p.label}
                    </span>
                  </button>
                );
              })}
            </div>

            <p
              style={{
                marginTop: 18,
                textAlign: 'center',
                fontSize: 11,
                color: 'rgba(255,255,255,0.25)',
                fontWeight: 500,
              }}
            >
              Цвет применяется ко всему приложению
            </p>
          </div>
        </div>,
        portalRoot
      )
    : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Изменить цвет темы"
        title="Изменить цвет темы"
        style={{ touchAction: 'manipulation' }}
        className={`grid place-items-center rounded-full transition-colors ${
          compact
            ? 'h-10 w-10 border border-white/10 bg-white/[0.04] text-white/70 hover:text-white'
            : 'h-9 w-9 border border-white/10 bg-white/[0.04] text-white/70 hover:text-white'
        }`}
      >
        <span
          className="grid h-[22px] w-[22px] place-items-center rounded-full"
          style={{ background: 'var(--color-accent)' }}
        >
          <Palette size={13} className="text-black/70" />
        </span>
      </button>
      {modal}
    </>
  );
}
