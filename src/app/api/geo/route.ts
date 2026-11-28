import { NextRequest, NextResponse } from 'next/server';
import { countryLabel, regionFromEmail, RESTRICTED_COUNTRIES, type RegionVerdict } from '@/lib/region';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function countryFromHeaders(req: NextRequest): string | null {
  const candidates = [
    'cf-ipcountry',
    'x-vercel-ip-country',
    'x-geo-country',
    'x-country-code',
    'fastly-client-country',
    'cloudfront-viewer-country',
  ];
  for (const h of candidates) {
    const v = req.headers.get(h);
    if (v && /^[A-Za-z]{2}$/.test(v) && v.toUpperCase() !== 'XX') return v.toUpperCase();
  }
  return null;
}

function clientIp(req: NextRequest): string | null {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.headers.get('x-real-ip');
}

/** Resolves a country code from an IP using a cascade of free geo services (with failover). */
async function countryFromIpLookup(ip: string | null): Promise<string | null> {
  if (!ip || /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|fe80:)/i.test(ip)) return null;
  const encoded = encodeURIComponent(ip);

  const providers: Array<() => Promise<string | null>> = [
    // 1. country.is — tiny JSON, very high rate limit
    async () => {
      const r = await fetch(`https://api.country.is/${encoded}`, {
        signal: AbortSignal.timeout(3500),
        next: { revalidate: 3600 },
      });
      if (!r.ok) return null;
      const j = (await r.json()) as { country?: string };
      return j.country ?? null;
    },
    // 2. ipwho.is
    async () => {
      const r = await fetch(`https://ipwho.is/${encoded}?fields=country_code`, {
        signal: AbortSignal.timeout(3500),
        next: { revalidate: 3600 },
      });
      if (!r.ok) return null;
      const j = (await r.json()) as { country_code?: string };
      return j.country_code ?? null;
    },
    // 3. ip-api.com
    async () => {
      const r = await fetch(`http://ip-api.com/json/${encoded}?fields=countryCode`, {
        signal: AbortSignal.timeout(3500),
        next: { revalidate: 3600 },
      });
      if (!r.ok) return null;
      const j = (await r.json()) as { countryCode?: string };
      return j.countryCode ?? null;
    },
  ];

  for (const provider of providers) {
    try {
      const code = await provider();
      if (code && /^[A-Za-z]{2}$/.test(code)) return code.toUpperCase();
    } catch {
      continue;
    }
  }
  return null;
}

async function detect(req: NextRequest, email?: string | null): Promise<RegionVerdict> {
  // 1. Email hint is the strongest explicit signal the user can give us
  const byEmail = regionFromEmail(email);
  if (byEmail) return byEmail;

  // 2. CDN / proxy geo headers
  const headerCountry = countryFromHeaders(req);
  if (headerCountry) {
    return {
      country: headerCountry,
      restricted: RESTRICTED_COUNTRIES.has(headerCountry),
      source: 'ip',
      label: countryLabel(headerCountry),
    };
  }

  // 3. IP geolocation lookup
  const ipCountry = await countryFromIpLookup(clientIp(req));
  if (ipCountry) {
    return {
      country: ipCountry,
      restricted: RESTRICTED_COUNTRIES.has(ipCountry),
      source: 'ip',
      label: countryLabel(ipCountry),
    };
  }

  return { country: null, restricted: false, source: 'unknown', label: 'Не определено' };
}

export async function GET(req: NextRequest) {
  const email = req.nextUrl.searchParams.get('email');

  if (req.nextUrl.searchParams.get('debug') === '1') {
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => {
      if (/ip|country|forward|real|geo|client/i.test(k)) headers[k] = v;
    });
    const ip = clientIp(req);
    return NextResponse.json(
      { detectedIp: ip, lookup: await countryFromIpLookup(ip), headers },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const verdict = await detect(req, email);
  return NextResponse.json(verdict, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { email?: string };
    const verdict = await detect(req, body.email);
    return NextResponse.json(verdict, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    const verdict = await detect(req);
    return NextResponse.json(verdict, { headers: { 'Cache-Control': 'no-store' } });
  }
}
