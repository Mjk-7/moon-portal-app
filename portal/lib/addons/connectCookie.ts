import { NextResponse } from 'next/server';

import { CONNECT_MINUTES, type NextStep } from './connect';

/*
 * The cookie that ties a sign-in elsewhere to the browser that started it.
 * It holds the same signed `state` that travels along in the address.
 */

export const CONNECT_COOKIE = 'portal_addon_connect';
const PATH = '/api/addons/callback';

/** Sends the browser on to Google, GitHub or Instagram. */
export function sendTo({ url, state }: NextStep, origin: string) {
  const response = NextResponse.redirect(url);
  response.cookies.set(CONNECT_COOKIE, state, {
    httpOnly: true,
    // Lax, so it is still sent when they lead back here.
    sameSite: 'lax',
    secure: origin.startsWith('https:'),
    path: PATH,
    maxAge: CONNECT_MINUTES * 60,
  });
  return response;
}

export const forgetState = (response: NextResponse) =>
  response.cookies.set(CONNECT_COOKIE, '', { path: PATH, maxAge: 0 });
