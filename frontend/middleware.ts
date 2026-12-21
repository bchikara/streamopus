import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { safeRedirect } from '@/lib/auth/safeRedirect';
import { PROTECTED_PATHS } from '@/lib/auth/sessionRules';
import { frameAncestorsFor } from '@/lib/embed/frame';
import { appHosts, customPathServed, isCustomHost } from '@/lib/whiteLabel/look';
import { hostVerified } from '@/lib/whiteLabel/hostCheck';

/**
 * Signed in = the API's HTTP-only `accessToken` cookie reaches this host. On
 * one host (local, e2e) it is the API host's cookie (cookies ignore ports); on
 * app.<domain> + api.<domain> the API sets it on COOKIE_DOMAIN (docs/DEPLOY.md
 * section 5). Only its presence is read here: the API checks the token itself,
 * and an expired one is renewed by the page (lib/auth/session.ts).
 *
 * A workspace's custom domain (adv-cdn-custom; on when NEXT_PUBLIC_APP_HOSTS
 * lists Cue's own hosts): only a verified domain is served, and only the
 * public pages (lib/whiteLabel/look.ts customPathServed); sign-in, the
 * dashboard and everything else are 404 there, so no Cue session ever lives
 * on it. The Host is looked up, never copied into a link or redirect.
 */

const OWN_HOSTS = appHosts(process.env.NEXT_PUBLIC_APP_HOSTS);

async function embedResponse(pathname: string): Promise<NextResponse> {
  const res = NextResponse.next();
  res.headers.set('Content-Security-Policy', `frame-ancestors ${await frameAncestorsFor(pathname.slice('/embed/'.length))}; object-src 'none'; base-uri 'self'`);
  return res;
}

async function customHostResponse(request: NextRequest, host: string): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const plain = (status: number, text: string) => new NextResponse(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (!(await hostVerified(host))) return plain(421, 'This domain is not set up.');
  if (!customPathServed(pathname)) return plain(404, 'Not found.');
  if (pathname.startsWith('/embed/')) return embedResponse(pathname);
  return NextResponse.next();
}

export async function middleware(request: NextRequest) {
  const host = request.headers.get('host') ?? '';
  if (isCustomHost(host, OWN_HOSTS)) return customHostResponse(request, host);

  const token = request.cookies.get('accessToken')?.value;
  const { pathname } = request.nextUrl;

  // The embeddable player: which sites may frame it is the host's choice, asked of the API (lib/embed/frame.ts).
  if (pathname.startsWith('/embed/')) return embedResponse(pathname);

  // Protected routes that require authentication
  const isProtectedRoute = PROTECTED_PATHS.some(route => pathname.startsWith(route));

  // Auth routes that should redirect to dashboard if already logged in
  const authRoutes = ['/signin', '/login', '/signup'];
  const isAuthRoute = authRoutes.some(route => pathname === route);

  // If trying to access protected route without token, redirect to sign-in.
  // `/signin` is the canonical auth route; `/login` is a legacy alias that
  // redirects here (see app/login/page.tsx).
  if (isProtectedRoute && !token) {
    const url = request.nextUrl.clone();
    url.pathname = '/signin';
    url.search = '';
    // The page they asked for, query included, so sign-in lands them back on it.
    url.searchParams.set('redirect', `${pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(url);
  }

  // If trying to access auth routes with token, check for redirect parameter
  // Not when the page sent them here because the API refused that cookie
  // (lib/auth/session.ts endSession): the cookie is stale, and bouncing back
  // would loop. Signing in replaces it.
  const expired = request.nextUrl.searchParams.get('expired') === 'true';
  if (isAuthRoute && token && !expired) {
    // Same-site paths only (lib/auth/safeRedirect); anything else goes to the dashboard.
    const target = safeRedirect(request.nextUrl.searchParams.get('redirect'));
    return NextResponse.redirect(new URL(target, request.nextUrl.origin));
  }

  return NextResponse.next();
}

// Every page: a custom host must never reach a page it does not serve. On Cue's own hosts only the
// sign-in and embed rules above act; every other page passes straight through.
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|mediapipe/).*)',
  ],
};
