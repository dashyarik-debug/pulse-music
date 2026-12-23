import { NextRequest, NextResponse } from 'next/server';
import { searchUnifiedCatalog, within } from '@/lib/catalog';
import { searchRadioStations } from '@/lib/radio';

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const q = (sp.get('q') ?? '').trim();
  if (!q) return NextResponse.json({ tracks: [], artists: [], albums: [], indieTracks: [], radio: [] });

  const originalsOnly = sp.get('originals') !== '0';

  try {
    const [catalog, radio] = await Promise.all([
      searchUnifiedCatalog(q, { originalsOnly, includeIndie: true }),
      within(searchRadioStations({ query: q, limit: 8 }), 2600, []),
    ]);

    return NextResponse.json({ ...catalog, radio }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json(
      { tracks: [], artists: [], albums: [], indieTracks: [], radio: [], error: 'catalog_unavailable' },
      { status: 502 }
    );
  }
}
