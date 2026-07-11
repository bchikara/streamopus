import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
  const token = request.cookies.get('accessToken')?.value;
  const { pathname } = request.nextUrl;

  // Protected routes that require authentication
  const protectedRoutes = ['/dashboard'];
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
    url.searchParams.set('redirect', pathname);
    return NextResponse.redirect(url);
  }

  // If trying to access auth routes with token, check for redirect parameter
  if (isAuthRoute && token) {
    const redirectParam = request.nextUrl.searchParams.get('redirect');
    const url = request.nextUrl.clone();

    // If there's a redirect parameter, use it; otherwise go to dashboard
    if (redirectParam) {
      url.pathname = redirectParam.split('?')[0]; // Get path without query
      // Preserve query params from redirect URL
      const redirectQuery = redirectParam.split('?')[1];
      if (redirectQuery) {
        const params = new URLSearchParams(redirectQuery);
        params.forEach((value, key) => {
          url.searchParams.set(key, value);
        });
      }
    } else {
      url.pathname = '/dashboard';
    }

    url.searchParams.delete('redirect'); // Clean up redirect param
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/signin',
    '/login',
    '/signup',
  ],
};
