import { NextResponse, type NextRequest } from 'next/server';

// Pages anyone may open.
const OPEN = ['/login', '/pay', '/api', '/_next', '/brand', '/favicon', '/icons', '/manifest.webmanifest'];

/** Sends people who are not signed in to the sign-in page. The API still checks every request. */
export function middleware(req: NextRequest) {
  // Page asked for.
  const { pathname, search } = req.nextUrl;
  // Open page: let it through.
  if (OPEN.some((p) => pathname === p || pathname.startsWith(p + '/'))) return NextResponse.next();
  // No sign-in cookie:
  if (!req.cookies.get('nc_token')) {
    // go to sign-in, and come back after.
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

// Run on pages, not on static files.
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg).*)'] };
