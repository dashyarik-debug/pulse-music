'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  Check,
  Globe2,
  Image as ImageIcon,
  Music4,
  Radio,
  Shield,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { useTurbo } from '@/store/turbo';
import { usePlayer } from '@/store/app';
import { useMounted } from '@/lib/hooks';

/**
 * «Встроенный ВПН» (server media tunnel) control:
 *  - auto-detects restricted regions (RU/BY/CN/IR...) by IP, timezone, locale or e-mail domain
 *  - shows an animated arrow pointing at the button until the user taps it
 *  - after the tap shows an explanatory modal with a «Понятно» button
 */
export function TurboShield() {
  const mounted = useMounted();
  const enabled = useTurbo((s) => s.enabled);
  const acknowledged = useTurbo((s) => s.acknowledged);
  const restricted = useTurbo((s) => s.restricted);
  const label = useTurbo((s) => s.countryLabel);
  const detected = useTurbo((s) => s.detected);
  const showModal = useTurbo((s) => s.showModal);
  const email = useTurbo((s) => s.email);

  const hasTrack = usePlayer((s) => s.index >= 0);
  const expanded = usePlayer((s) => s.expanded);
  const [emailDraft, setEmailDraft] = useState(email);

  // Run region detection once on boot
  useEffect(() => {
    if (!mounted) return;
    void useTurbo.getState().detect();
  }, [mounted]);

  if (!mounted || expanded) return null;

  const showHint = restricted && !acknowledged;
  const bottomOffset = hasTrack ? 'bottom-[150px]' : 'bottom-[86px]';

  const handlePress = () => {
    const st = useTurbo.getState();
    const next = !st.enabled;
    st.setEnabled(next);
    st.acknowledge();
    st.setShowModal(true);
  };

  return (
    <>
      {/* Floating shield button + pointing arrow */}
      <div className={`pointer-events-none fixed ${bottomOffset} inset-x-0 z-[55] mx-auto w-full max-w-[520px] px-3`}>
        <div className="flex flex-col items-end gap-1.5">
          <AnimatePresence>
            {showHint && (
              <motion.div
                initial={{ opacity: 0, y: -8, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className="pointer-events-auto max-w-[290px] rounded-2xl border border-accent/40 bg-[#14141d]/96 px-3.5 py-2.5 shadow-2xl shadow-black/70 backdrop-blur-xl"
              >
                <p className="text-[11px] font-extrabold leading-snug text-white">
                  Вы из {label === 'Не определено' ? 'России' : label}?
                </p>
                <p className="mt-0.5 text-[11px] leading-snug text-white/65">
                  Включите наш ВПН-туннель, чтобы всё работало корректно — YouTube и обложки у вас заблокированы.
                </p>
                <div className="mt-1 flex justify-end">
                  <motion.span
                    animate={{ y: [0, 6, 0] }}
                    transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut' }}
                    className="text-accent"
                  >
                    <ArrowDown size={20} strokeWidth={3} />
                  </motion.span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <motion.button
            type="button"
            onClick={handlePress}
            whileTap={{ scale: 0.92 }}
            animate={showHint ? { scale: [1, 1.07, 1] } : { scale: 1 }}
            transition={showHint ? { repeat: Infinity, duration: 1.4, ease: 'easeInOut' } : undefined}
            aria-label={enabled ? 'ВПН-туннель включён' : 'Включить встроенный ВПН'}
            className={`pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-black shadow-2xl backdrop-blur-xl transition-colors ${
              enabled
                ? 'border border-accent/50 bg-accent text-black shadow-accent/30'
                : showHint
                  ? 'border border-accent/60 bg-[#14141d]/95 text-accent shadow-black/70'
                  : 'border border-white/15 bg-[#14141d]/90 text-white/70 shadow-black/60'
            }`}
          >
            {enabled ? <ShieldCheck size={16} strokeWidth={2.8} /> : <Shield size={16} strokeWidth={2.6} />}
            {enabled ? 'ВПН включён' : 'Включить ВПН'}
            {enabled && (
              <motion.span
                animate={{ opacity: [1, 0.35, 1] }}
                transition={{ repeat: Infinity, duration: 1.6 }}
                className="h-1.5 w-1.5 rounded-full bg-black"
              />
            )}
          </motion.button>
        </div>
      </div>

      {/* Explanatory modal shown right after the first tap */}
      <AnimatePresence>
        {showModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[90] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
            onClick={() => useTurbo.getState().setShowModal(false)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0, scale: 0.97 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: 30, opacity: 0, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[420px] overflow-hidden rounded-3xl border border-accent/30 bg-[#12121a] shadow-2xl shadow-black/80"
            >
              <div className="relative bg-gradient-to-br from-accent/15 via-transparent to-transparent p-5">
                <button
                  type="button"
                  onClick={() => useTurbo.getState().setShowModal(false)}
                  aria-label="Закрыть"
                  className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-white/40 hover:text-white"
                >
                  <X size={16} />
                </button>

                <div className="flex items-center gap-3">
                  <span
                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${
                      enabled ? 'bg-accent text-black' : 'bg-white/10 text-white/70'
                    }`}
                  >
                    {enabled ? <ShieldCheck size={24} strokeWidth={2.6} /> : <Shield size={24} strokeWidth={2.4} />}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display text-lg font-black leading-tight text-white">
                      {enabled ? 'ВПН-туннель включён' : 'ВПН-туннель выключен'}
                    </h3>
                    <p className="mt-0.5 text-xs text-white/55">
                      Регион: <span className="font-bold text-accent">{label}</span>
                      {detected ? '' : ' · определяем…'}
                    </p>
                  </div>
                </div>

                <p className="mt-4 text-[13px] leading-relaxed text-white/75">
                  <strong className="text-white">Включите наш ВПН, если у вас недоступен YouTube или аналоги.</strong>{' '}
                  Всё аудио, обложки и поиск пойдут через наш зарубежный сервер — приложение будет работать полностью,
                  даже когда YouTube заблокирован у вашего провайдера.
                </p>

                <div className="mt-4 space-y-2">
                  {[
                    { icon: <Music4 size={14} />, text: 'Музыка качается нашим сервером, а не вашим телефоном' },
                    { icon: <ImageIcon size={14} />, text: 'Обложки идут через наш туннель вместо заблокированных CDN' },
                    { icon: <Radio size={14} />, text: 'Встроенный видеоплеер отключается — остаётся чистое аудио' },
                    { icon: <Zap size={14} />, text: 'Работает без сторонних ВПН-приложений и без настройки' },
                  ].map((f) => (
                    <div key={f.text} className="flex items-start gap-2.5">
                      <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent">
                        {f.icon}
                      </span>
                      <p className="text-[12px] leading-snug text-white/60">{f.text}</p>
                    </div>
                  ))}
                </div>

                {/* Optional email-based region refinement */}
                <div className="mt-4 rounded-2xl border border-white/10 bg-black/35 p-3">
                  <p className="flex items-center gap-1.5 text-[11px] font-bold text-white/70">
                    <Globe2 size={12} className="text-accent" />
                    Уточнить страну по e-mail (необязательно)
                  </p>
                  <div className="mt-2 flex gap-2">
                    <input
                      value={emailDraft}
                      onChange={(e) => setEmailDraft(e.target.value)}
                      type="email"
                      inputMode="email"
                      placeholder="you@mail.ru"
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-white outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={() => void useTurbo.getState().setEmail(emailDraft)}
                      disabled={!emailDraft.includes('@')}
                      className="shrink-0 rounded-xl bg-white/10 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
                    >
                      Проверить
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    onClick={() => useTurbo.getState().toggle()}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-2xl border py-3 text-xs font-black transition-colors ${
                      enabled
                        ? 'border-white/15 bg-white/[0.06] text-white/70'
                        : 'border-accent/40 bg-accent/10 text-accent'
                    }`}
                  >
                    {enabled ? 'Выключить ВПН' : 'Включить ВПН'}
                  </button>
                  <button
                    type="button"
                    onClick={() => useTurbo.getState().setShowModal(false)}
                    className="flex flex-[1.2] items-center justify-center gap-1.5 rounded-2xl bg-accent py-3 text-sm font-black text-black shadow-lg shadow-accent/25 transition-transform active:scale-[0.97]"
                  >
                    <Check size={16} strokeWidth={3} /> Понятно
                  </button>
                </div>

                <p className="mt-3 flex items-center justify-center gap-1 text-center text-[10px] text-white/35">
                  <Sparkles size={10} className="text-accent" />
                  Туннель встроен в приложение — ставить сторонний ВПН не нужно
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
