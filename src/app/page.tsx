'use client';
import { clientTimeout } from '@/lib/client-timeout';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowUpRight, AudioLines, Play, Radio, RefreshCw, Upload } from 'lucide-react';
import type { ArtistSummary, Track } from '@/lib/types';
import { TurboShield } from '@/components/turbo-shield';
import { GENRES } from '@/lib/genres';
import { rememberStreams } from '@/lib/playback';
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

  const [rotation, setRotation] = useState<Track[] | null>(null);
  const featured = rotation?.length ? rotation : uploaded.filter((t) => t.isFullAudio);
  const hero = featured[0];
  const isHeroPlaying = usePlayer((s) =>
    Boolean(s.playing && s.index >= 0 && hero && s.queue[s.index]?.id === hero.id),
  );
  const currentPlayingId = usePlayer((s) => (s.index >= 0 ? s.queue[s.index]?.id : undefined));
  const playing = usePlayer((s) => s.playing);

  useEffect(() => {
    let alive = true;

    const reload = () => {
      setError(false);
      setReloadKey((key) => key + 1);
    };
    window.addEventListener('online', reload);
    const ctrl = new AbortController();
    void fetch('/api/listen', { signal: clientTimeout(6000, ctrl.signal) })
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        rememberStreams(data.streams || {});
        setRotation(data.tracks || []);
      })
      .catch(() => {
        if (alive) setRotation([]);
      });
    fetch('/api/trending?limit=16', { signal: clientTimeout(8500, ctrl.signal) })
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        const ru: Track[] = data.russiaTop ?? data.tracks ?? [];
        const gl: Track[] = data.globalTop ?? [];
        setRussiaTop(ru.length ? ru : gl);
        setGlobalTop(gl);
        setArtists(data.artists ?? []);
        setRadio(data.radio ?? []);
        setUploaded(data.uploaded ?? []);
        if (!ru.length && !gl.length) setError(true);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
      ctrl.abort();
      window.removeEventListener('online', reload);
    };
  }, [reloadKey]);

  return (
    <div className="home px-4">
      {/* Header */}
      <header
        className="sticky top-0 z-30 -mx-4 flex items-center justify-between bg-[#08080d]/85 px-4 pb-3 pt-4 backdrop-blur-xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}
      >
        <Link
          href="/"
          className="flex items-center gap-1.5 text-[24px] font-black tracking-tighter text-white"
        >
          <AudioLines className="text-accent" size={28} strokeWidth={3} />
          Pulse
        </Link>
        <div className="flex items-center gap-2">
          <TurboShield />
          <ThemePicker compact />
          <Link
            href="/library?tab=uploads"
            className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-bold text-white/80 transition-colors hover:border-accent/40 hover:text-white"
          >
            <Upload size={13} className="text-accent" /> Свои MP3
          </Link>
        </div>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-4">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Слушать</h1>
        <InstallBanner />
      </div>
      {error ? (
        <div className="mt-10 flex flex-col items-center gap-4 rounded-3xl border border-white/10 bg-white/[0.03] p-8 text-center">
          <Radio size={28} className="text-white/30" />
          <p className="text-sm text-white/50">
            Каталог временно недоступен. Попробуй ещё раз или открой сохранённую музыку.
          </p>
          <Link
            className="text-accent"
            href="/library?tab=downloads"
            onClick={(e) => {
              if (!navigator.onLine) {
                e.preventDefault();
                location.assign(e.currentTarget.href);
              }
            }}
          >
            Скачанные треки
          </Link>
          <button
            type="button"
            onClick={() => {
              setError(false);
              setReloadKey((k) => k + 1);
            }}
            className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-black transition-transform active:scale-95"
          >
            <RefreshCw size={15} /> Обновить
          </button>
        </div>
      ) : null}

      {/* Hero original hit */}
      {(hero || !rotation) && (
        <section className="pt-4">
          {hero ? (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              whileTap={{ scale: 0.98 }}
              onClick={() =>
                isHeroPlaying
                  ? usePlayer.getState().togglePlay()
                  : usePlayer.getState().playTracks(featured, 0)
              }
              className="feature group relative isolate flex w-full items-center justify-between gap-3 overflow-hidden rounded-[26px] p-5 text-left sm:p-9"
            >
              <ArtImage
                track={hero}
                preferLarge
                className="absolute inset-0 -z-20 h-full w-full scale-125 opacity-60 blur-3xl"
              />
              <div className="absolute inset-0 -z-10 bg-gradient-to-r from-black/60 to-transparent" />
              <div className="min-w-0">
                <p className="mb-4 flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[.18em] text-accent">
                  <AudioLines size={16} />
                  {hero.source === 'audius' ? 'Audius · Трек дня' : 'Моя музыка'}
                </p>
                <span className="line-clamp-2 break-words text-[clamp(22px,5vw,48px)] font-extrabold leading-[1.05] tracking-tight">
                  {hero.title}
                </span>
                <p className="mt-1.5 truncate text-sm text-white/75 sm:text-lg">{hero.artist}</p>
                <span className="mt-5 inline-flex items-center gap-2 rounded-full bg-accent px-4 py-3 text-xs font-extrabold text-black">
                  {isHeroPlaying ? <EqBars className="h-4 w-4" /> : <Play size={15} fill="currentColor" />}
                  {isHeroPlaying ? 'Пауза' : 'Слушать'}
                </span>
              </div>
              <ArtImage
                track={hero}
                preferLarge
                className="aspect-square w-[43%] max-w-[280px] shrink-0 rounded-[18px] shadow-2xl transition-transform duration-500 group-hover:scale-[1.025]"
              />
            </motion.button>
          ) : (
            <div className="h-[230px] sm:h-[348px] w-full animate-pulse rounded-[28px] bg-white/[0.05]" />
          )}
        </section>
      )}

      {rotation && rotation.length > 1 && (
        <section className="pt-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-lg font-bold tracking-tight">Слушать сейчас</h2>
            <span className="text-xs font-medium text-accent">Audius</span>
          </div>
          <div className="-mx-2">
            {rotation.slice(1, 6).map((t, i) => (
              <TrackRow key={t.id} track={t} queue={rotation} index={i + 1} />
            ))}
          </div>
        </section>
      )}
      {/* Personalized «Для тебя» recommendations (likes + downloads + listening history) */}
      <ForYouSection />

      {/* Popular Original Artists */}
      {!error && (
        <section className="pt-7">
          <div className="mb-3 flex items-end justify-between">
            <h2 className="font-display text-[17px] font-bold tracking-tight text-white">Артисты</h2>
            <Link
              href="/search"
              className="flex items-center gap-0.5 text-xs font-semibold text-white/40 hover:text-accent"
            >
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
            <h2 className="font-display text-[17px] font-bold tracking-tight text-white">Популярное</h2>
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
              <h2 className="font-display text-[17px] font-bold tracking-tight text-white">
                Прямой эфир 24/7
              </h2>
              <p className="text-xs text-white/45">Радиостанции</p>
            </div>
            <Link href="/radio" className="flex items-center gap-0.5 text-xs font-semibold text-accent">
              Все станции <ArrowUpRight size={13} />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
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
                    <span className="mt-0.5 block truncate text-[11px] text-white/45">
                      {st.genre ?? 'LIVE 24/7'}
                    </span>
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
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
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
            <h2 className="font-display text-[17px] font-bold tracking-tight text-white">Мировой чарт</h2>
          </div>
          <div className="-mx-2">
            {globalTop
              ? globalTop.map((t, i) => <TrackRow key={t.id} track={t} queue={globalTop} index={i} />)
              : Array.from({ length: 8 }, (_, i) => <TrackRowSkeleton key={i} />)}
          </div>
        </section>
      )}

      <p className="pb-4 pt-2 text-center text-[11px] font-medium text-white/25">Pulse Music</p>
    </div>
  );
}
