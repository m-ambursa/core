import { NextResponse, type NextRequest } from 'next/server';

const OPEN = ['/login', '/pay', '/api', '/_next', '/brand', '/favicon', '/icons', '/manifest.webmanifest'];

/** Sends people who are not signed in to the sign-in page. The API still checks every request. */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (OPEN.some((p) => pathname === p || pathname.startsWith(p + '/'))) return NextResponse.next();
  if (!req.cookies.get('nc_token')) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg).*)'] };
