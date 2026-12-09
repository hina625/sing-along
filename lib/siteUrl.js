/**
 * Public site origin for links that leave the browser (emails, calendar files,
 * share buttons). NEXT_PUBLIC_BASE_URL is inlined at build time; if a build
 * misses it, links fall back to the production domain instead of "undefined/…".
 * No trailing slash.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_BASE_URL || 'https://hgsingalong.com').replace(/\/+$/, '');
