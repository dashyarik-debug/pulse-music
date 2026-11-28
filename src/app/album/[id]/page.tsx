import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Disc3 } from 'lucide-react';
import { getAlbumDetail } from '@/lib/catalog';
import { TrackRow } from '@/components/track-row';
import { CollectionPlayButtons } from '@/components/collection-play-buttons';

export const dynamic = 'force-dynamic';

export default async function AlbumPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await getAlbumDetail(id);
  if (!detail) notFound();

  const { album, tracks } = detail;

  return (
    <div className="px-4 pb-8">
      <header
        className="sticky top-0 z-30 -mx-4 flex items-center gap-3 bg-[#08080d]/80 px-4 pb-3 backdrop-blur-xl"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)' }}
      >
        <Link
          href={album.artistId ? `/artist/${album.artistId}` : '/'}
          aria-label="Назад"
          className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white/70 transition-colors hover:text-white"
        >
          <ArrowLeft size={17} />
        </Link>
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-accent">Студийный альбом</p>
          <h1 className="truncate font-display text-lg font-bold leading-tight tracking-tight text-white">{album.title}</h1>
        </div>
      </header>

      <div className="mt-3 flex flex-col items-center text-center">
        <div className="w-56 overflow-hidden rounded-[26px] shadow-2xl shadow-black/70 ring-1 ring-white/10">
          {album.coverLarge || album.cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={album.coverLarge ?? album.cover} alt={album.title} className="aspect-square w-full object-cover" />
          ) : (
            <div className="grid aspect-square w-full place-items-center bg-white/[0.06]">
              <Disc3 size={48} className="text-white/30" />
            </div>
          )}
        </div>
        <h2 className="mt-4 font-display text-xl font-black leading-tight text-white">{album.title}</h2>
        <p className="mt-1 text-sm text-white/60">
          {album.artistId ? (
            <Link href={`/artist/${album.artistId}`} className="font-semibold text-accent hover:underline">
              {album.artist}
            </Link>
          ) : (
            album.artist
          )}
          {album.releaseDate ? <span className="text-white/40"> · {album.releaseDate.slice(0, 4)}</span> : null}
          <span className="text-white/40"> · {tracks.length} трек(ов)</span>
        </p>
        <div className="mt-4">
          <CollectionPlayButtons tracks={tracks} />
        </div>
      </div>

      <section className="pt-6">
        <div className="-mx-2">
          {tracks.map((t, i) => (
            <TrackRow key={t.id} track={t} queue={tracks} index={i} showIndex={i + 1} />
          ))}
        </div>
      </section>
    </div>
  );
}
