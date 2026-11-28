import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Disc3, Users } from 'lucide-react';
import { getArtistDetail } from '@/lib/catalog';
import { formatPlays } from '@/lib/format';
import { TrackRow } from '@/components/track-row';
import { CollectionPlayButtons } from '@/components/collection-play-buttons';

export const dynamic = 'force-dynamic';

export default async function ArtistPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await getArtistDetail(id);
  if (!detail) notFound();

  const { artist, topTracks, albums } = detail;

  return (
    <div className="px-4 pb-8">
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
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-accent">Официальный артист</p>
          <h1 className="truncate font-display text-lg font-bold leading-tight tracking-tight text-white">{artist.name}</h1>
        </div>
      </header>

      {/* Hero banner */}
      <div className="relative mt-2 overflow-hidden rounded-[28px] border border-white/10 bg-[#12121a]">
        {artist.pictureLarge ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={artist.pictureLarge}
            alt={artist.name}
            className="aspect-[16/11] w-full object-cover object-top"
          />
        ) : (
          <div className="aspect-[16/11] w-full bg-gradient-to-br from-violet-800/40 to-black" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#08080d] via-black/40 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-5">
          {artist.fans ? (
            <p className="mb-1 inline-flex items-center gap-1.5 text-xs font-semibold text-white/70">
              <Users size={13} className="text-accent" /> {formatPlays(artist.fans)} слушателей
            </p>
          ) : null}
          <h2 className="font-display text-2xl font-black tracking-tight text-white drop-shadow">{artist.name}</h2>
          <div className="mt-3">
            <CollectionPlayButtons tracks={topTracks} />
          </div>
        </div>
      </div>

      {/* Top original tracks */}
      <section className="pt-6">
        <h3 className="mb-2 font-display text-[17px] font-bold tracking-tight text-white">Главные треки</h3>
        <div className="-mx-2">
          {topTracks.map((t, i) => (
            <TrackRow key={t.id} track={t} queue={topTracks} index={i} />
          ))}
        </div>
      </section>

      {/* Official discography */}
      {albums.length > 0 && (
        <section className="pt-7">
          <h3 className="mb-3 font-display text-[17px] font-bold tracking-tight text-white">Альбомы и релизы</h3>
          <div className="grid grid-cols-2 gap-3">
            {albums.map((al) => (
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
                      className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="grid aspect-square w-full place-items-center">
                      <Disc3 size={32} className="text-white/30" />
                    </div>
                  )}
                </div>
                <p className="mt-2.5 truncate text-sm font-bold text-white">{al.title}</p>
                <p className="mt-0.5 truncate text-xs text-white/45">
                  {al.releaseDate ? al.releaseDate.slice(0, 4) : 'Альбом'}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
