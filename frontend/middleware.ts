import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { safeRedirect } from '@/lib/auth/safeRedirect';

export function middleware(request: NextRequest) {
  const token = request.cookies.get('accessToken')?.value;
  const { pathname } = request.nextUrl;

  // Protected routes that require authentication
  const protectedRoutes = ['/dashboard', '/support'];
  const isProtectedRoute = protectedRoutes.some(route => pathname.startsWith(route));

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
  if (isAuthRoute && token) {
    // Same-site paths only (lib/auth/safeRedirect); anything else goes to the dashboard.
    const target = safeRedirect(request.nextUrl.searchParams.get('redirect'));
    return NextResponse.redirect(new URL(target, request.nextUrl.origin));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/support/:path*',
    '/signin',
    '/login',
    '/signup',
  ],
};
