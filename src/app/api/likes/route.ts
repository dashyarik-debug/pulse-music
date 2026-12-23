import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { deviceLikes } from '@/db/schema';
import type { Track } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const deviceId = (req.nextUrl.searchParams.get('deviceId') ?? '').trim();
  if (!process.env.DATABASE_URL || !deviceId) return NextResponse.json({ likes: [] });

  try {
    const rows = await db
      .select()
      .from(deviceLikes)
      .where(eq(deviceLikes.deviceId, deviceId))
      .orderBy(desc(deviceLikes.likedAt))
      .limit(300);
    return NextResponse.json({
      likes: rows.map((r) => ({
        track: r.trackJson as Track,
        likedAt: r.likedAt.getTime(),
      })),
    });
  } catch {
    return NextResponse.json({ likes: [] });
  }
}

export async function POST(req: NextRequest) {
  if (!process.env.DATABASE_URL) return Response.json({error:'База данных не подключена'},{status:503});
  try {
    const body = (await req.json()) as {
      deviceId?: string;
      track?: Track;
      liked?: boolean;
    };
    const deviceId = (body.deviceId ?? '').trim();
    const track = body.track;
    if (!deviceId || !track?.id) {
      return NextResponse.json({ error: 'Missing deviceId or track' }, { status: 400 });
    }

    await db
      .delete(deviceLikes)
      .where(and(eq(deviceLikes.deviceId, deviceId), eq(deviceLikes.trackId, track.id)));

    if (body.liked) {
      await db.insert(deviceLikes).values({
        deviceId,
        trackId: track.id,
        trackJson: track,
      });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
