import { NextRequest, type NextFetchEvent } from 'next/server';
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';

// Pages that require a signed-in user. /plans is intentionally public (pricing
// page; it prompts sign-in itself on purchase). /api is NOT listed: every API
// route enforces auth server-side.
const protectedRoute = createRouteMatcher([
  '/dashboard(.*)',
  '/checkout',
  '/welcome',
]);

const clerkHandler = clerkMiddleware(async (auth, req) => {
  if (protectedRoute(req)) await auth.protect();
});

// Behind nginx, if `X-Forwarded-Proto` isn't forwarded, Next fills it in as
// "http" and Clerk builds `redirect_url=http://…` sign-in redirects, which
// Clerk then rejects (deep links lost after sign-in). The real fix is in nginx
// (`proxy_set_header X-Forwarded-Proto $scheme;`); as a guard, when the request
// is for our public https host (NEXT_PUBLIC_BASE_URL) but claims http, tell
// Clerk the truth before it derives any URLs.
const PUBLIC_BASE = (() => {
  try {
    return process.env.NEXT_PUBLIC_BASE_URL ? new URL(process.env.NEXT_PUBLIC_BASE_URL) : null;
  } catch {
    return null;
  }
})();

function withHttpsForwarding(req: NextRequest): NextRequest {
  if (!PUBLIC_BASE || PUBLIC_BASE.protocol !== 'https:') return req;
  if (req.method !== 'GET' && req.method !== 'HEAD') return req;

  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '')
    .split(',')[0]
    .trim()
    .split(':')[0]
    .toLowerCase();
  const baseHost = PUBLIC_BASE.hostname.toLowerCase();
  if (host !== baseHost && host !== `www.${baseHost}`) return req;

  const proto = (req.headers.get('x-forwarded-proto') || '').split(',')[0].trim();
  if (proto === 'https') return req;

  // Only the headers change. Keep req.url as is: Clerk passes auth state on by
  // rewriting to req.url, and an https://localhost URL there makes Next proxy
  // the request out to that address (every page 500s).
  const headers = new Headers(req.headers);
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-forwarded-port', '443');
  return new NextRequest(req.url, { headers, method: req.method });
}

export default function middleware(req: NextRequest, event: NextFetchEvent) {
  return clerkHandler(withHttpsForwarding(req), event);
}

export const config = {
  // Skip static files, Next internals and /.well-known (app-link association
  // files must be served without any auth/handshake redirects).
  matcher: ['/((?!.+\\.[\\w]+$|_next|\\.well-known).*)', '/', '/(api|trpc)(.*)'],
};
