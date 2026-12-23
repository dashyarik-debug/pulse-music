'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Radio as RadioIcon, Search, Sparkles, X } from 'lucide-react';
import type { Track } from '@/lib/types';
import { useDebounced } from '@/lib/hooks';
import { TrackRow, TrackRowSkeleton } from '@/components/track-row';

const RADIO_TAGS = [
  { id: '', label: 'Россия · Топ FM' },
  { id: 'pop', label: 'Поп-хиты' },
  { id: 'rock', label: 'Рок' },
  { id: 'hiphop', label: 'Хип-хоп' },
  { id: 'phonk', label: 'Фонк' },
  { id: 'lofi', label: 'Lo-Fi 24/7' },
  { id: 'synthwave', label: 'Синтвейв' },
  { id: 'electronic', label: 'Электроника' },
  { id: 'jazz', label: 'Джаз' },
  { id: 'classical', label: 'Классика' },
];

export default function RadioPage() {
  const [curated, setCurated] = useState<Track[]>([]);
  const [stations, setStations] = useState<Track[] | null>(null);
  const [tag, setTag] = useState('');
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim(), 350);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;

    const sp = new URLSearchParams();
    if (debounced) sp.set('q', debounced);
    else if (tag) sp.set('tag', tag);

    fetch(`/api/radio?${sp.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        setCurated(data.curated ?? []);
        setStations(data.stations ?? []);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setStations([]);
        setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [debounced, tag]);

  return (
    <div className="px-4 pb-8">
      <header
        className="sticky top-0 z-30 -mx-4 bg-[#08080d]/85 px-4 pb-3 backdrop-blur-xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}
      >
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-[24px] font-bold leading-tight tracking-tight text-white">Радио 24/7</h1>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-white/45">
              <Sparkles size={12} className="text-accent" />
              Полные оригинальные хиты в прямом эфире · работает в фоне
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1.5 text-[11px] font-black uppercase tracking-wider text-accent">
            <RadioIcon size={13} className="animate-pulse" /> LIVE
          </span>
        </div>

        {/* Search radio stations */}
        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-2.5 focus-within:border-accent/60">
          <Search size={17} className="shrink-0 text-white/35" />
          <input
            value={query}
            onChange={(e) => {setQuery(e.target.value);}}
            type="search"
            placeholder="Найти радиостанцию (Record, DFM, BBC, Lofi…)"
            className="w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/30 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="grid h-6 w-6 place-items-center rounded-full bg-white/10 text-white/60"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Genre pills */}
        {!debounced && (
          <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-0.5">
            {RADIO_TAGS.map((t) => (
              <button
                key={t.id || 'ru'}
                type="button"
                onClick={() => {if(tag!==t.id)setLoading(true); setTag(t.id);}}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
                  tag === t.id
                    ? 'bg-accent text-black'
                    : 'border border-white/10 bg-white/[0.04] text-white/65 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Curated verified FM stations */}
      {!debounced && !tag && curated.length > 0 && (
        <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="pt-4">
          <h2 className="mb-2 font-display text-[16px] font-bold tracking-tight text-white">Главные FM-станции</h2>
          <div className="-mx-2">
            {curated.map((st, i) => (
              <TrackRow key={st.id} track={st} queue={curated} index={i} />
            ))}
          </div>
        </motion.section>
      )}

      {/* Directory stations */}
      <section className="pt-5">
        <h2 className="mb-2 font-display text-[16px] font-bold tracking-tight text-white">
          {debounced ? `Станции по запросу «${debounced}»` : tag ? 'Популярные станции жанра' : 'Ещё в эфире'}
        </h2>
        <div className="-mx-2">
          {loading ? (
            Array.from({ length: 7 }, (_, i) => <TrackRowSkeleton key={i} />)
          ) : stations && stations.length > 0 ? (
            stations.map((st, i) => <TrackRow key={st.id} track={st} queue={stations} index={i} />)
          ) : (
            <p className="mx-2 rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center text-sm text-white/45">
              Станции не найдены. Попробуй другой запрос.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
