'use client';

import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Loader2, Sparkles, X } from 'lucide-react';
import { usePlayer } from '@/store/app';
import { formatBytes } from '@/lib/format';

export function DownloadToast() {
  const notice = usePlayer((s) => s.dlNotice);
  const expanded = usePlayer((s) => s.expanded);
  const hasMini = usePlayer((s) => s.index >= 0 && !s.expanded);
  const setDlNotice = usePlayer((s) => s.setDlNotice);

  const positionClass = expanded
    ? 'fixed inset-x-0 top-16 z-[70] mx-auto w-full max-w-[500px] px-3'
    : hasMini
      ? 'fixed inset-x-0 bottom-[138px] z-[70] mx-auto w-full max-w-[520px] px-2'
      : 'fixed inset-x-0 bottom-[74px] z-[70] mx-auto w-full max-w-[520px] px-2';

  return (
    <AnimatePresence>
      {notice && (
        <div className={`pointer-events-none ${positionClass}`}>
          <motion.div
            key={notice.trackId + notice.stage}
            initial={{ y: expanded ? -20 : 24, opacity: 0, scale: 0.96 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: expanded ? -16 : 20, opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            className="pointer-events-auto relative overflow-hidden rounded-2xl border border-accent/35 bg-[#14141d]/95 p-3 shadow-2xl shadow-black/80 backdrop-blur-2xl"
          >
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
              {notice.stage === 'done' ? (
                <CheckCircle2 size={19} />
              ) : notice.stage === 'error' ? (
                <AlertCircle size={19} className="text-red-400" />
              ) : (
                <Loader2 size={18} className="animate-spin" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-xs font-extrabold text-white">
                  {notice.stage === 'converting'
                    ? 'Авто-ss конвертация с YouTube…'
                    : notice.stage === 'downloading'
                      ? `Скачивание в приложение · ${Math.round(notice.progress * 100)}%`
                      : notice.stage === 'done'
                        ? 'Трек скачан в приложение!'
                        : 'Не удалось скачать трек'}
                </p>
              </div>

              <p className="mt-0.5 truncate text-[11px] text-white/55">
                {notice.artist} — {notice.trackTitle}
                {notice.stage === 'downloading' && notice.totalBytes
                  ? ` · ${formatBytes(notice.loadedBytes ?? 0)} / ${formatBytes(notice.totalBytes)}`
                  : notice.stage === 'done' && notice.totalBytes
                    ? ` · ${formatBytes(notice.totalBytes)}`
                    : notice.message
                      ? ` · ${notice.message}`
                      : ''}
              </p>

              {notice.ssUrl && (
                <p className="mt-0.5 flex items-center gap-1 truncate font-mono text-[10px] text-accent/80">
                  <Sparkles size={10} className="shrink-0" />
                  {notice.ssUrl.replace(/^https?:\/\/(www\.)?/, '')}
                </p>
              )}
            </div>

            {notice.stage === 'done' && (
              <Link
                href="/library?tab=downloads"
                onClick={() => {
                  usePlayer.getState().setExpanded(false);
                  setDlNotice(null);
                }}
                className="shrink-0 rounded-xl bg-accent px-3 py-1.5 text-[11px] font-black text-black transition-transform active:scale-95"
              >
                Открыть
              </Link>
            )}

            <button
              type="button"
              aria-label="Закрыть уведомление"
              onClick={() => setDlNotice(null)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/40 hover:text-white"
            >
              <X size={14} />
            </button>
          </div>

          {(notice.stage === 'converting' || notice.stage === 'downloading') && (
            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-200 ease-out"
                style={{ width: `${Math.max(8, Math.round(notice.progress * 100))}%` }}
              />
            </div>
          )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
