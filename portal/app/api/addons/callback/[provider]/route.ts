import { type NextRequest, NextResponse } from 'next/server';

import {
  finishConnect,
  startConnect,
  typeOfProvider,
} from '@/lib/addons/connect';
import {
  CONNECT_COOKIE,
  forgetState,
  sendTo,
} from '@/lib/addons/connectCookie';
import { readState } from '@/lib/addons/secrets';
import { findAddon, requireProjectLead } from '@/lib/addons/server';
import type { ConnectResult } from '@/lib/addons/types';
import { originOf } from '@/lib/mcp/tokens';
import { APP_ROUTES } from '@/utils/constants/appInfo';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Params = { params: { provider: string } };

/**
 * Where Google, GitHub and Instagram send the browser after the owner signed
 * in (or did not). Ends on the project's KPI tab, saying how it went. GitHub
 * also leads here after someone picked repos, and then signs them in.
 */
export async function GET(request: NextRequest, { params }: Params) {
  const origin = originOf(request);
  const query = request.nextUrl.searchParams;
  const type = typeOfProvider(params.provider);
  const cookie = request.cookies.get(CONNECT_COOKIE)?.value ?? null;
  /** GitHub: what happened on the page to pick repos. */
  const setup = type === 'GITHUB' ? query.get('setup_action') : null;
  // GitHub may leave the state out when only the picked repos changed.
  const given = query.get('state') ?? (setup ? cookie : null);
  const state = readState(given);
  // Not a sign-in that started here.
  if (!type || !given || !state)
    return NextResponse.redirect(new URL(APP_ROUTES.projects, origin));

  const back = (result: ConnectResult) => {
    const url = new URL(
      `${APP_ROUTES.projects}/${encodeURIComponent(state.projectId)}`,
      origin,
    );
    url.search = new URLSearchParams({ view: 'kpi', addon: result }).toString();
    const response = NextResponse.redirect(url);
    forgetState(response);
    return response;
  };

  if (state.expires < Date.now() || cookie !== given) return back('expired');
  const { response, project, user } = await requireProjectLead(state.projectId);
  if (response || !project || !user || user.id !== state.userId)
    return back('failed');
  const addon = await findAddon(project.id, state.addonId);
  if (!addon || addon.type !== type) return back('failed');

  const code = query.get('code');
  if (code) {
    const step = { code, state: given, picked: !!state.picked };
    const next = await finishConnect(addon, step, user.id, origin);
    return typeof next === 'string' ? back(next) : sendTo(next, origin);
  }
  if (setup === 'request') return back('requested');
  if (setup) return sendTo(startConnect(addon, user.id, origin, true), origin);
  return back('denied');
}
