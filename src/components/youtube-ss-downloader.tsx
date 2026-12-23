'use client';

import { useState } from 'react';
import { CheckCircle2, Download, Loader2, Play } from 'lucide-react';
import { downloadYoutubeLinkToApp } from '@/lib/download';
import { usePlayer } from '@/store/app';
import type { Track } from '@/lib/types';

export function YoutubeSsDownloader({
  initialValue = '',
  compact = false,
  onDownloaded,
}: {
  initialValue?: string;
  compact?: boolean;
  onDownloaded?: (track: Track) => void;
}) {
  const [input, setInput] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [lastTrack, setLastTrack] = useState<Track | null>(null);

  const effectiveInput = input || initialValue;

  const handleDownload = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const target = effectiveInput.trim();
    if (!target || busy) return;
    setBusy(true);
    setLastTrack(null);
    const savedTrack = await downloadYoutubeLinkToApp(target);
    setBusy(false);
    if (savedTrack) {
      setLastTrack(savedTrack);
      setInput('');
      onDownloaded?.(savedTrack);
    }
  };

  return (
    <div className="rounded-3xl border border-accent/25 bg-gradient-to-br from-accent/[0.11] via-white/[0.03] to-transparent p-4">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-accent text-black shadow-lg shadow-accent/20">
          <Download size={19} strokeWidth={2.5} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-extrabold leading-tight text-white">
            Скачать трек с YouTube в приложение
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-white/55">
            Вставь ссылку или название песни. Сохраняй только те записи, на скачивание которых у тебя есть разрешение.
          </p>
        </div>
      </div>

      {!compact && (
        <form onSubmit={handleDownload} className="mt-3 flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="https://youtube.com/watch?v=... или название трека"
            className="min-w-0 flex-1 rounded-2xl border border-white/12 bg-black/45 px-3.5 py-2.5 text-xs font-medium text-white outline-none transition-colors placeholder:text-white/30 focus:border-accent"
          />
          <button
            type="submit"
            disabled={busy || !effectiveInput.trim()}
            className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-accent px-4 py-2.5 text-xs font-black text-black transition-transform active:scale-95 disabled:opacity-40"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} strokeWidth={2.6} />}
            {busy ? 'Качаю…' : 'В приложение'}
          </button>
        </form>
      )}

      {compact && (
        <button
          type="button"
          disabled={busy || !effectiveInput.trim()}
          onClick={() => void handleDownload()}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-accent py-3 text-xs font-black text-black transition-transform active:scale-[0.98] disabled:opacity-45"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} strokeWidth={2.6} />}
          {busy ? 'Подготовка записи…' : 'Скачать этот трек с YouTube в приложение'}
        </button>
      )}

      {lastTrack && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-accent/30 bg-accent/10 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2 size={16} className="shrink-0 text-accent" />
            <span className="truncate text-xs font-bold text-white">
              {lastTrack.artist} — {lastTrack.title}
            </span>
          </div>
          <button
            type="button"
            onClick={() => usePlayer.getState().playTrack(lastTrack)}
            className="flex shrink-0 items-center gap-1 rounded-xl bg-accent px-2.5 py-1 text-[11px] font-black text-black"
          >
            <Play size={11} fill="currentColor" /> Играть
          </button>
        </div>
      )}
    </div>
  );
}
