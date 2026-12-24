'use client';
import { ReleaseControls } from '@/components/release-controls';
import { releaseIds } from '@/lib/releases';
import { canonical, isAlternate, exactAlbumQuery } from '@/lib/studio';
import { clientTimeout } from '@/lib/client-timeout';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Disc3, History, Search as SearchIcon, ShieldCheck, TrendingUp, Users, X } from 'lucide-react';
import type { AlbumSummary, ArtistSummary, Track } from '@/lib/types';
import { GENRES, POPULAR_QUERIES } from '@/lib/genres';
import { useDebounced } from '@/lib/hooks';
import { useLibrary } from '@/store/app';
import { isYoutubeOrSsUrl } from '@/lib/ss-youtube';
import { TrackRow, TrackRowSkeleton } from '@/components/track-row';
import { YoutubeSsDownloader } from '@/components/youtube-ss-downloader';

type SearchTab = 'all' | 'tracks' | 'artists' | 'albums' | 'indie' | 'radio';

type SearchPayload = {
  tracks: Track[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  indieTracks: Track[];
  radio: Track[];
};

function SearchInner() {
  const params = useSearchParams();
  const initial = params.get('q') ?? '';
  const [query, setQuery] = useState(initial);
  const [originalsOnly, setOriginalsOnly] = useState(true);
  const [tab, setTab] = useState<SearchTab>('all');
  const debounced = useDebounced(query.trim(), 320);

  const [data, setData] = useState<SearchPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const recentSearches = useLibrary((s) => s.recentSearches);
  const addRecentSearch = useLibrary((s) => s.addRecentSearch);
  const clearRecentSearches = useLibrary((s) => s.clearRecentSearches);

  const runSearch = useCallback(
    (q: string, origOnly: boolean) => {
      if (!q) {
        setData(null);
        setLoading(false);
        setFailed(false);
        return;
      }
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const words = q.split(/\s+/).map(canonical).filter(Boolean);
      const local = Object.values(useLibrary.getState().downloads)
        .map((d) => d.track)
        .filter((t) => {
          const text = canonical([t.artist, t.title, t.album].join(' '));
          return (
            words.length &&
            words.every((w) => text.includes(w)) &&
            (!origOnly || !isAlternate(t.title, t.artist, t.album))
          );
        });
      const ids = new Set(local.map((t) => t.id));
      const cached = { tracks: local, artists: [], albums: [], indieTracks: [], radio: [] };
      setData(local.length ? cached : null);
      if (!navigator.onLine) {
        setData(cached);
        setFailed(!local.length);
        setLoading(false);
        return;
      }
      setLoading(true);
      setFailed(false);
      fetch(`/api/search?q=${encodeURIComponent(q)}&originals=${origOnly ? '1' : '0'}`, {
        signal: clientTimeout(11000, ctrl.signal),
      })
        .then((r) => {
          if (!r.ok) throw new Error('search');
          return r.json();
        })
        .then((res) => {
          if (ctrl.signal.aborted) return;
          const payload: SearchPayload = {
            tracks: [...local, ...(res.tracks ?? []).filter((t: Track) => !ids.has(t.id))],
            artists: res.artists ?? [],
            albums: res.albums ?? [],
            indieTracks: (res.indieTracks ?? []).filter((t: Track) => !ids.has(t.id)),
            radio: res.radio ?? [],
          };
          setData(payload);
          setLoading(false);
          if (payload.tracks.length > 0 || payload.artists.length > 0) addRecentSearch(q);
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          setLoading(false);
          setFailed(!local.length);
          setData(cached);
        });
    },
    [addRecentSearch],
  );

  useEffect(() => {
    const timer = setTimeout(() => runSearch(debounced, originalsOnly), 0);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [debounced, originalsOnly, runSearch]);

  const idle = !debounced;
  const playable = data
    ? [...data.tracks.filter((t) => t.isFullAudio || !!t.directAudioUrl), ...data.indieTracks]
    : [];
  const releases = data?.tracks.filter((t) => releaseIds(t).length) ?? [];
  const primaryAlbum = data?.albums.find((a) => exactAlbumQuery(debounced, a));
  const totalFound = data
    ? data.tracks.length +
      data.artists.length +
      data.albums.length +
      data.indieTracks.length +
      data.radio.length
    : 0;

  return (
    <div className="px-4 pb-8">
      <header
        className="sticky top-0 z-30 -mx-4 bg-[#08080d]/85 px-4 pb-3 backdrop-blur-xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-[25px] font-bold leading-tight tracking-tight text-white">
            Поиск
          </h1>
          <button
            type="button"
            onClick={() => setOriginalsOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-extrabold transition-all ${
              originalsOnly
                ? 'bg-accent text-black shadow-md shadow-accent/20'
                : 'border border-white/15 bg-white/[0.05] text-white/60'
            }`}
            title="Скрывать каверы, трибьюты, караоке и бутлеги"
          >
            {originalsOnly ? <Check size={13} strokeWidth={3} /> : <ShieldCheck size={13} />}
            Только оригиналы
          </button>
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-3 transition-colors focus-within:border-accent/60">
          <SearchIcon size={18} className="shrink-0 text-white/35" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim()) {
                addRecentSearch(query.trim());
                inputRef.current?.blur();
              }
            }}
            type="search"
            enterKeyHint="search"
            placeholder="Артист, оригинальный трек, альбом…"
            className="w-full min-w-0 bg-transparent text-[15px] font-medium text-white outline-none placeholder:text-white/30 [&::-webkit-search-cancel-button]:hidden"
            aria-label="Поиск музыки"
          />
          {query ? (
            <button
              type="button"
              aria-label="Очистить"
              onClick={() => {
                setQuery('');
                setData(null);
                inputRef.current?.focus();
              }}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/10 text-white/60 active:scale-90"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>

        {!idle && (
          <div className="no-scrollbar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-0.5">
            {(
              [
                { id: 'all', label: 'Все' },
                { id: 'indie', label: 'Аудио · ' + playable.length },
                { id: 'tracks', label: `Треки${data ? ` · ${data.tracks.length}` : ''}` },
                { id: 'artists', label: `Артисты${data ? ` · ${data.artists.length}` : ''}` },
                { id: 'albums', label: `Альбомы${data ? ` · ${data.albums.length}` : ''}` },

                { id: 'radio', label: `Радио${data ? ` · ${data.radio.length}` : ''}` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
                  tab === t.id
                    ? 'bg-white text-black'
                    : 'border border-white/10 bg-white/[0.04] text-white/60 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </header>

      <AnimatePresence mode="wait">
        {idle ? (
          <motion.div
            key="idle"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pt-4"
          >
            <div className="mb-5">
              <YoutubeSsDownloader />
            </div>

            {recentSearches.length > 0 && (
              <section>
                <div className="mb-2.5 flex items-center justify-between">
                  <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-white/40">
                    <History size={13} /> Недавние
                  </h2>
                  <button
                    type="button"
                    onClick={clearRecentSearches}
                    className="text-xs font-semibold text-white/35 hover:text-white/70"
                  >
                    Очистить
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recentSearches.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setQuery(q)}
                      className="rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-2 text-sm font-medium text-white/75 transition-colors hover:border-accent/40 hover:text-white"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="pt-6">
              <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-white/40">
                <TrendingUp size={13} /> Популярные артисты
              </h2>
              <div className="flex flex-wrap gap-2">
                {POPULAR_QUERIES.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setQuery(q)}
                    className="rounded-full bg-gradient-to-r from-white/[0.07] to-white/[0.03] px-3.5 py-2 text-sm font-medium text-white/80 ring-1 ring-white/10 transition-colors hover:ring-accent/40 hover:text-white"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </section>

            <section className="pt-7">
              <h2 className="mb-3 text-xs font-bold uppercase tracking-[0.18em] text-white/40">Все жанры</h2>
              <div className="grid grid-cols-2 gap-2.5">
                {GENRES.map((g) => (
                  <Link
                    key={g.name}
                    href={`/genre?g=${encodeURIComponent(g.name)}`}
                    className={`relative block h-[68px] overflow-hidden rounded-2xl bg-gradient-to-br ${g.gradient} p-3.5 transition-transform active:scale-[0.97]`}
                  >
                    <span className="relative z-10 text-sm font-bold text-white drop-shadow">{g.label}</span>
                    <span className="absolute -bottom-4 -right-3 h-14 w-14 rotate-12 rounded-xl bg-black/20" />
                  </Link>
                ))}
              </div>
            </section>
          </motion.div>
        ) : (
          <motion.div
            key="results"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="pt-4"
          >
            {isYoutubeOrSsUrl(query) && (
              <div className="mb-4">
                <YoutubeSsDownloader initialValue={query} compact onDownloaded={() => setQuery('')} />
              </div>
            )}

            {failed ? (
              <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center text-sm text-white/50">
                Не удалось выполнить поиск. Проверь интернет и попробуй снова.
              </p>
            ) : loading && !data ? (
              <div className="-mx-2">
                {Array.from({ length: 8 }, (_, i) => (
                  <TrackRowSkeleton key={i} />
                ))}
              </div>
            ) : data && totalFound > 0 ? (
              <div className="space-y-6">
                {tab === 'all' && primaryAlbum && (
                  <Link
                    className="block rounded-2xl p-4 bg-accent/10 hover:bg-accent/15"
                    href={'/album/' + primaryAlbum.id}
                  >
                    <span className="text-xs font-semibold text-accent">Открыть альбом</span>
                    <p className="font-bold">
                      {primaryAlbum.artist} · {primaryAlbum.title}
                    </p>
                  </Link>
                )}
                {(tab === 'all' || tab === 'indie') && playable.length > 0 && (
                  <section>
                    <h2 className="mb-1.5 text-sm font-bold text-accent">
                      Доступно в аудиоплеере · {playable.length}
                    </h2>
                    <div className="-mx-2">
                      {(tab === 'all' ? playable.slice(0, 6) : playable).map((t, i) => (
                        <TrackRow key={t.id} track={t} queue={playable} index={i} />
                      ))}
                    </div>
                  </section>
                )}
                {tab === 'indie' && !playable.length && (
                  <p className="text-sm text-white/65">
                    Открытых полных аудиозаписей по этому запросу нет. Проверь раздел «Все».
                  </p>
                )}
                {(tab === 'all' || tab === 'tracks') && releases.length > 0 && (
                  <section className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-bold">Студийные записи на YouTube</h2>
                      <p className="text-xs text-white/60">Воспроизведение в открытом плеере</p>
                    </div>
                    <ReleaseControls tracks={releases} />
                  </section>
                )}
                {/* Artists */}
                {(tab === 'all' || tab === 'artists') && data.artists.length > 0 && (
                  <section>
                    <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.18em] text-white/45">
                      Официальные артисты
                    </h2>
                    <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                      {data.artists.map((a) => (
                        <Link
                          key={a.id}
                          href={`/artist/${a.id}`}
                          className="group flex w-[88px] shrink-0 flex-col items-center text-center"
                        >
                          <div className="grid h-[82px] w-[82px] place-items-center overflow-hidden rounded-full bg-white/[0.06] ring-2 ring-white/10 group-hover:ring-accent">
                            {a.pictureLarge || a.picture ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={a.pictureLarge ?? a.picture}
                                alt={a.name}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Users size={24} className="text-white/30" />
                            )}
                          </div>
                          <span className="mt-2 line-clamp-2 text-xs font-bold leading-tight text-white/85">
                            {a.name}
                          </span>
                        </Link>
                      ))}
                    </div>
                  </section>
                )}

                {/* Live Radio matches */}
                {(tab === 'all' || tab === 'tracks') &&
                  data.tracks.some((t) => tab !== 'all' || !playable.includes(t)) && (
                    <section>
                      <div className="mb-1.5 flex items-center justify-between">
                        <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-white/45">
                          Треки ({data.tracks.length})
                        </h2>
                        {loading && <span className="text-[11px] text-accent">обновляю…</span>}
                      </div>
                      <div className="-mx-2">
                        {(tab === 'all'
                          ? data.tracks.filter((t) => !playable.includes(t)).slice(0, 20)
                          : data.tracks
                        ).map((t, i) => (
                          <TrackRow
                            key={`${t.id}-${i}`}
                            track={t}
                            queue={data.tracks}
                            index={data.tracks.indexOf(t)}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                {/* Studio Albums */}
                {(tab === 'all' || tab === 'albums') && data.albums.length > 0 && (
                  <section>
                    <h2 className="mb-2.5 text-xs font-bold uppercase tracking-[0.18em] text-white/45">
                      Альбомы
                    </h2>
                    <div className="grid grid-cols-2 gap-3">
                      {(tab === 'all' ? data.albums.slice(0, 4) : data.albums).map((al) => (
                        <Link
                          key={al.id}
                          href={`/album/${al.id}`}
                          className="group rounded-3xl bg-white/[0.04] p-3 transition-colors hover:bg-white/[0.08]"
                        >
                          <div className="overflow-hidden rounded-2xl bg-white/[0.06]">
                            {al.coverLarge || al.cover ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={al.coverLarge ?? al.cover}
                                alt={al.title}
                                loading="lazy"
                                className="aspect-square w-full object-cover"
                              />
                            ) : (
                              <div className="grid aspect-square w-full place-items-center">
                                <Disc3 size={30} className="text-white/30" />
                              </div>
                            )}
                          </div>
                          <p className="mt-2 truncate text-sm font-bold text-white">{al.title}</p>
                          <p className="truncate text-xs text-white/45">{al.artist}</p>
                        </Link>
                      ))}
                    </div>
                  </section>
                )}

                {/* Free Independent Full MP3s */}
                {(tab === 'all' || tab === 'radio') && data.radio.length > 0 && (
                  <section>
                    <h2 className="mb-1.5 text-xs font-bold uppercase tracking-[0.18em] text-white/45">
                      Радиостанции 24/7
                    </h2>
                    <div className="-mx-2">
                      {data.radio.map((st, i) => (
                        <TrackRow key={st.id} track={st} queue={data.radio} index={i} />
                      ))}
                    </div>
                  </section>
                )}
              </div>
            ) : data ? (
              <div className="flex flex-col items-center gap-3 rounded-3xl border border-white/10 bg-white/[0.03] p-10 text-center">
                <SearchIcon size={26} className="text-white/25" />
                <p className="text-sm font-medium text-white/50">
                  По запросу «{debounced}» ничего не нашлось.
                  <br />
                  Попробуй изменить запрос или отключить фильтр.
                </p>
              </div>
            ) : null}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <div className="px-4 pt-20">
          {Array.from({ length: 8 }, (_, i) => (
            <TrackRowSkeleton key={i} />
          ))}
        </div>
      }
    >
      <SearchInner />
    </Suspense>
  );
}
