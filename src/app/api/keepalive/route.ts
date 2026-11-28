import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Keep-alive endpoint: called by the SW's internal timer and by the client
 * every 4 minutes. Prevents the sandbox from sleeping and returns current
 * SW version so clients can detect when a code update is available.
 */
export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      ts: Date.now(),
      swVersion: 'pulse-v12',
    },
    {
      headers: {
        'Cache-Control': 'no-store',
        'X-SW-Version': 'pulse-v16',
      },
    }
  );
}
