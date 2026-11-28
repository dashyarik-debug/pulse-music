import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, Music2 } from 'lucide-react';
import { GENRES } from '@/lib/genres';
import { getGenreTracks } from '@/lib/catalog';
import { TrackRow } from '@/components/track-row';
import type { Track } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function GenrePage({ searchParams }: { searchParams: Promise<{ g?: string }> }) {
  const { g } = await searchParams;
  if (!g) redirect('/');

  const def = GENRES.find((x) => x.name.toLowerCase() === g.toLowerCase());
  const label = def?.label ?? g;
  const gradient = def?.gradient ?? 'from-violet-500 to-fuchsia-700';
  const deezerId = def?.deezerId ?? 0;

  let tracks: Track[] = [];
  let failed = false;
  try {
    tracks = await getGenreTracks(deezerId, 40);
  } catch {
    failed = true;
  }

  return (
    <div className="px-4">
      <header
        className="sticky top-0 z-30 -mx-4 flex items-center gap-3 bg-[#08080d]/80 px-4 pb-3 backdrop-blur-xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}
      >
        <Link
          href="/"
          aria-label="Назад"
          className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white/70 transition-colors hover:text-white"
        >
          <ArrowLeft size={17} />
        </Link>
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-white/40">Жанр · Оригиналы</p>
          <h1 className="truncate font-display text-lg font-bold leading-tight tracking-tight text-white">{label}</h1>
        </div>
      </header>

      <div className={`relative mt-2 h-36 overflow-hidden rounded-3xl bg-gradient-to-br ${gradient}`}>
        <Music2 className="absolute -bottom-6 -right-4 h-40 w-40 -rotate-12 text-white/15" strokeWidth={1} />
        <div className="absolute bottom-4 left-5">
          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-white/75">Официальный чарт</p>
          <p className="font-display text-2xl font-black uppercase tracking-tight text-white drop-shadow">{label}</p>
        </div>
      </div>

      <div className="pb-6 pt-4">
        {failed ? (
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center text-sm text-white/50">
            Не удалось загрузить чарт. Попробуй позже.
          </p>
        ) : tracks.length === 0 ? (
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center text-sm text-white/50">
            В этом жанре пока пусто.
          </p>
        ) : (
          <div className="-mx-2">
            {tracks.map((t, i) => (
              <TrackRow key={`${t.id}-${i}`} track={t} queue={tracks} index={i} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
