import { NextRequest, NextResponse } from 'next/server';
import {within} from '@/lib/catalog';
import { CURATED_RADIO_TRACKS, searchRadioStations } from '@/lib/radio';

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const q = (sp.get('q') ?? '').trim();
  const tag = (sp.get('tag') ?? '').trim();
  const country = (sp.get('country') ?? '').trim();

  if (!q && !tag && !country) {
    const ruTop = await within(searchRadioStations({ countrycode: 'RU', limit: 16 }),3000,[]);
    return NextResponse.json({
      curated: CURATED_RADIO_TRACKS,
      stations: ruTop,
    });
  }

  const stations = await searchRadioStations({
    query: q || undefined,
    tag: tag || undefined,
    countrycode: country || undefined,
    limit: 30,
  });

  return NextResponse.json({ curated: CURATED_RADIO_TRACKS, stations });
}
