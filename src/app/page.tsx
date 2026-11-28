'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowUpRight, Download, Flame, Play, Radio, RefreshCw, Sparkles, Upload } from 'lucide-react';
import type { ArtistSummary, Track } from '@/lib/types';
import { greeting } from '@/lib/format';
import { GENRES } from '@/lib/genres';
import { usePlayer } from '@/store/app';
import { ArtImage } from '@/components/art-image';
import { ForYouSection } from '@/components/for-you-section';
import { InstallBanner } from '@/components/install-banner';
import { ThemePicker } from '@/components/theme-picker';
import { TrackCard, TrackCardSkeleton } from '@/components/track-card';
import { EqBars, TrackRow, TrackRowSkeleton } from '@/components/track-row';

export default function HomePage() {
  const [russiaTop, setRussiaTop] = useState<Track[] | null>(null);
  const [globalTop, setGlobalTop] = useState<Track[] | null>(null);
  const [artists, setArtists] = useState<ArtistSummary[] | null>(null);
  const [radio, setRadio] = useState<Track[]>([]);
  const [uploaded, setUploaded] = useState<Track[]>([]);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const hero = russiaTop?.[0] ?? globalTop?.[0];
  const isHeroPlaying = usePlayer((s) => Boolean(s.playing && s.index >= 0 && hero && s.queue[s.index]?.id === hero.id));
  const currentPlayingId = usePlayer((s) => (s.index >= 0 ? s.queue[s.index]?.id : undefined));
  const playing = usePlayer((s) => s.playing);

  useEffect(() => {
    let alive = true;
    setError(false);
    fetch('/api/trending?limit=16')
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        const ru: Track[] = data.russiaTop ?? data.tracks ?? [];
        const gl: Track[] = data.globalTop ?? [];
        setRussiaTop(ru);
        setGlobalTop(gl);
        setArtists(data.artists ?? []);
        setRadio(data.radio ?? []);
        setUploaded(data.uploaded ?? []);
        if (!ru.length && !gl.length) setError(true);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  return (
    <div className="px-4">
      {/* Header */}
      <header
        className="sticky top-0 z-30 -mx-4 flex items-center justify-between bg-[#08080d]/85 px-4 pb-3 pt-4 backdrop-blur-xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}
      >
        <Link href="/" className="flex items-baseline gap-1 font-display text-lg font-black uppercase tracking-tight text-white">
          Pulse<span className="text-accent">.</span>
        </Link>
        <div className="flex items-center gap-2">
          <ThemePicker compact />
          <Link
            href="/library?tab=uploads"
            className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-bold text-white/80 transition-colors hover:border-accent/40 hover:text-white"
          >
            <Upload size={13} className="text-accent" /> Свои MP3
          </Link>
          <Link
            href="/install"
            aria-label="Установить приложение"
            className="grid h-9 w-9 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white/70 transition-colors hover:text-white"
          >
            <Download size={16} />
          </Link>
        </div>
      </header>

      {/* Greeting */}
      <motion.section initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} className="pt-3">
        <h1 className="font-display text-[25px] font-bold leading-tight tracking-tight text-white">{greeting()}</h1>
        <p className="mt-1.5 flex items-center gap-1.5 text-[13px] font-medium text-white/45">
          <Sparkles size={13} className="text-accent" />
          Оригинальные исполнители · мировые чарты · радио 24/7
        </p>
      </motion.section>

      {/* Install banner */}
      <div className="pt-4">
        <InstallBanner />
      </div>

      {error ? (
        <div className="mt-10 flex flex-col items-center gap-4 rounded-3xl border border-white/10 bg-white/[0.03] p-8 text-center">
          <Radio size={28} className="text-white/30" />
          <p className="text-sm text-white/50">Каталог временно недоступен. Проверь интернет и попробуй ещё раз.</p>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-black transition-transform active:scale-95"
          >
            <RefreshCw size={15} /> Обновить
          </button>
        </div>
      ) : null}

      {/* Hero original hit */}
      {!error && (
        <section className="pt-6">
          {hero ? (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              whileTap={{ scale: 0.98 }}
              onClick={() =>
                isHeroPlaying
                  ? usePlayer.getState().togglePlay()
                  : usePlayer.getState().playTracks(russiaTop?.length ? russiaTop : [hero], 0)
              }
              className="relative block w-full overflow-hidden rounded-[28px] text-left"
            >
              <ArtImage track={hero} preferLarge className="aspect-[16/10] w-full" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-5">
                <div className="min-w-0">
                  <p className="mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-black">
                    <Flame size={11} /> Топ чарт · Оригинал
                  </p>
                  <p className="truncate text-lg font-bold leading-tight text-white">{hero.title}</p>
                  <p className="mt-0.5 truncate text-sm text-white/65">{hero.artist}</p>
                </div>
                <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent text-black shadow-xl shadow-accent/25">
                  {isHeroPlaying ? (
                    <EqBars className="h-5 w-5 text-black" />
                  ) : (
                    <Play size={24} fill="currentColor" className="ml-1" />
                  )}
                </span>
              </div>
            </motion.button>
          ) : (
            <div className="aspect-[16/10] w-full animate-pulse rounded-[28px] bg-white/[0.05]" />
          )}
        </section>
      )}

      {/* Personalized «Для тебя» recommendations (likes + downloads + listening history) */}
      <ForYouSection />

      {/* Popular Original Artists */}
      {!error && (
        <section className="pt-7">
          <div className="mb-3 flex items-end justify-between">
            <h2 className="font-display text-[17px] font-bold tracking-tight text-white">Оригинальные артисты</h2>
            <Link href="/search" className="flex items-center gap-0.5 text-xs font-semibold text-white/40 hover:text-accent">
              Поиск <ArrowUpRight size={13} />
            </Link>
          </div>
          <div className="no-scrollbar -mx-4 flex snap-x gap-3.5 overflow-x-auto px-4 pb-1">
            {artists
              ? artists.map((a) => (
                  <Link
                    key={a.id}
                    href={`/artist/${a.id}`}
                    className="group flex w-[92px] shrink-0 snap-start flex-col items-center text-center"
                  >
                    <div className="h-[86px] w-[86px] overflow-hidden rounded-full bg-white/[0.06] ring-2 ring-white/10 transition-all group-hover:ring-accent">
                      {a.pictureLarge || a.picture ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={a.pictureLarge ?? a.picture}
                          alt={a.name}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : null}
                    </div>
                    <span className="mt-2 line-clamp-2 text-xs font-bold leading-tight text-white/85 group-hover:text-white">
                      {a.name}
                    </span>
                  </Link>
                ))
              : Array.from({ length: 5 }, (_, i) => (
                  <div key={i} className="flex w-[92px] shrink-0 flex-col items-center">
                    <div className="h-[86px] w-[86px] animate-pulse rounded-full bg-white/[0.07]" />
                    <div className="mt-2 h-3 w-16 animate-pulse rounded-full bg-white/[0.06]" />
                  </div>
                ))}
          </div>
        </section>
      )}

      {/* User uploaded full MP3s if present */}
      {uploaded.length > 0 && (
        <section className="pt-7">
          <div className="mb-2 flex items-end justify-between">
            <h2 className="font-display text-[17px] font-bold tracking-tight text-white">Загруженные MP3</h2>
            <Link href="/library?tab=uploads" className="text-xs font-semibold text-accent">
              Все ({uploaded.length})
            </Link>
          </div>
          <div className="-mx-2">
            {uploaded.slice(0, 4).map((t, i) => (
              <TrackRow key={t.id} track={t} queue={uploaded} index={i} />
            ))}
          </div>
        </section>
      )}

      {/* Top Hits in Russia */}
      {!error && (
        <section className="pt-7">
          <div className="mb-3 flex items-end justify-between">
            <h2 className="font-display text-[17px] font-bold tracking-tight text-white">Топ хитов в России</h2>
            <Link
              href="/search"
              className="flex items-center gap-0.5 text-xs font-semibold text-white/40 transition-colors hover:text-accent"
            >
              Весь каталог <ArrowUpRight size={13} />
            </Link>
          </div>
          <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
            {russiaTop
              ? russiaTop.map((t, i) => <TrackCard key={t.id} track={t} queue={russiaTop} index={i} />)
              : Array.from({ length: 6 }, (_, i) => <TrackCardSkeleton key={i} />)}
          </div>
        </section>
      )}

      {/* Live Radio 24/7 quick bar (full non-stop original hits!) */}
      {radio.length > 0 && (
        <section className="pt-7">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 className="font-display text-[17px] font-bold tracking-tight text-white">Прямой эфир 24/7</h2>
              <p className="text-xs text-white/45">Полные оригинальные хиты без остановки</p>
            </div>
            <Link href="/radio" className="flex items-center gap-0.5 text-xs font-semibold text-accent">
              Все станции <ArrowUpRight size={13} />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {radio.slice(0, 4).map((st, idx) => {
              const active = currentPlayingId === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() =>
                    active ? usePlayer.getState().togglePlay() : usePlayer.getState().playTracks(radio, idx)
                  }
                  className={`flex items-center gap-3 rounded-2xl border p-3 text-left transition-all active:scale-[0.98] ${
                    active
                      ? 'border-accent/50 bg-accent/15'
                      : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.07]'
                  }`}
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent text-black">
                    {active && playing ? <EqBars className="h-4 w-4 text-black" /> : <Radio size={18} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-extrabold text-white">
                      {st.title.split('—')[0]?.trim()}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-white/45">{st.genre ?? 'LIVE 24/7'}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Official Genres */}
      <section className="pt-8">
        <h2 className="mb-3 font-display text-[17px] font-bold tracking-tight text-white">Жанры</h2>
        <div className="grid grid-cols-2 gap-2.5">
          {GENRES.slice(0, 8).map((g, i) => (
            <motion.div
              key={g.name}
              initial={{ opacity: 0, y: 10 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.03 }}
            >
              <Link
                href={`/genre?g=${encodeURIComponent(g.name)}`}
                className={`relative block h-[72px] overflow-hidden rounded-2xl bg-gradient-to-br ${g.gradient} p-3.5 transition-transform active:scale-[0.97]`}
              >
                <span className="relative z-10 text-[15px] font-bold text-white drop-shadow">{g.label}</span>
                <span className="absolute -bottom-5 -right-4 h-16 w-16 rotate-12 rounded-xl bg-black/20" />
                <span className="absolute -bottom-2 right-6 h-10 w-10 rotate-[30deg] rounded-lg bg-white/10" />
              </Link>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Global Top Chart */}
      {!error && (
        <section className="pb-6 pt-8">
          <div className="mb-2 flex items-end justify-between">
            <h2 className="font-display text-[17px] font-bold tracking-tight text-white">Мировой чарт (Оригиналы)</h2>
          </div>
          <div className="-mx-2">
            {globalTop
              ? globalTop.map((t, i) => <TrackRow key={t.id} track={t} queue={globalTop} index={i} />)
              : Array.from({ length: 8 }, (_, i) => <TrackRowSkeleton key={i} />)}
          </div>
        </section>
      )}

      <p className="pb-4 pt-2 text-center text-[11px] font-medium text-white/25">
        Pulse · официальные релизы артистов, мировые чарты, радио 24/7 и личная фонотека
      </p>
    </div>
  );
}
