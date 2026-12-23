import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';

const SESSION_COOKIE_NAME = 'amoge_session';
// Must match src/lib/env.ts default fallback exactly so Edge & Node never disagree
const DEFAULT_DEV_SECRET = 'dev-only-insecure-secret-change-in-production-00000000';

const PROTECTED_PREFIXES = [
  '/projects',
  '/price-list',
  '/offers',
  '/pi',
  '/po',
  '/wo',
  '/challans',
  '/demand-notes',
  '/copilot',
  '/reviews',
  '/admin',
];

function getJwtSecretBytes(): Uint8Array {
  const raw = (process.env.SESSION_SECRET || DEFAULT_DEV_SECRET)
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2');
  return new TextEncoder().encode(raw || DEFAULT_DEV_SECRET);
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (!isProtected) {
    return NextResponse.next();
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    const loginUrl = new URL('/login', req.url);
    loginUrl.searchParams.set('next', pathname);
    return NextResponse.redirect(loginUrl);
  }

  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes(), {
      algorithms: ['HS256'],
    });

    // Enforce admin-only routes at the edge as defense-in-depth
    if (pathname.startsWith('/admin') && payload.role !== 'admin') {
      return NextResponse.redirect(new URL('/projects', req.url));
    }

    return NextResponse.next();
  } catch {
    const loginUrl = new URL('/login', req.url);
    loginUrl.searchParams.set('next', pathname);
    const res = NextResponse.redirect(loginUrl);
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }
}

export const config = {
  matcher: [
    '/projects/:path*',
    '/price-list/:path*',
    '/offers/:path*',
    '/pi/:path*',
    '/po/:path*',
    '/wo/:path*',
    '/challans/:path*',
    '/demand-notes/:path*',
    '/copilot/:path*',
    '/reviews/:path*',
    '/admin/:path*',
  ],
};
