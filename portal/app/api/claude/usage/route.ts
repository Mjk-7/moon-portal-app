import { NextResponse } from 'next/server';

import { receiveUsage, UsageUploadError } from '@/lib/claude/usage/sync';

export const dynamic = 'force-dynamic';

/** Uploads are numbers only; this is far above what nine days come to. */
const MAX_BYTES = 2_000_000;

const say = (text: string, status = 200) =>
  new NextResponse(text, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

/**
 * Where the usage script (public/claude/usage.sh) sends a computer's Claude
 * usage. It signs in with the short-lived code from the command the MCP
 * server gave Claude, not with a session, so it is exempt from the API key
 * (middlewares/apiKey.ts). The answer is one plain line for Claude to read.
 */
export async function POST(request: Request) {
  const bearer =
    (request.headers.get('authorization') ?? '').match(
      /^Bearer\s+(\S+)$/i,
    )?.[1] ?? null;
  const raw = await request.text().catch(() => '');
  if (raw.length > MAX_BYTES)
    return say('That is too much to send at once.', 413);
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return say('The Portal could not read this.', 400);
  }
  try {
    return say(await receiveUsage(bearer, payload));
  } catch (error) {
    if (error instanceof UsageUploadError)
      return say(error.message, error.status);
    console.error('Claude usage upload', error);
    return say('The Portal could not save this just now.', 500);
  }
}
