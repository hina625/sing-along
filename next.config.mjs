/** @type {import('next').NextConfig} */

// ---------------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------------

// Clerk's Frontend API host is encoded in the publishable key
// (pk_test_/pk_live_ + base64("<host>$")). Derive it so the CSP keeps working
// when the project moves from the dev instance to production keys / a custom
// Clerk domain (e.g. clerk.hgsingalong.com).
function clerkFrontendHost() {
  const pk = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || '';
  const encoded = pk.split('_')[2];
  if (!encoded) return null;
  try {
    const host = Buffer.from(encoded, 'base64').toString('utf8').replace(/\$$/, '').trim();
    return /^[a-z0-9.-]+$/i.test(host) ? host : null;
  } catch {
    return null;
  }
}

function hostOf(url) {
  try {
    return url ? new URL(url).host : null;
  } catch {
    return null;
  }
}

const isDev = process.env.NODE_ENV !== 'production';
const clerkHost = clerkFrontendHost();
const livekitHost = hostOf(process.env.NEXT_PUBLIC_LIVEKIT_URL);
const adsHost = hostOf(process.env.NEXT_PUBLIC_ADS_API_URL);

const uniq = (arr) => [...new Set(arr.filter(Boolean))];

const clerkSources = uniq([
  'https://*.clerk.accounts.dev',
  'https://*.clerk.com',
  'https://clerk.hgsingalong.com',
  clerkHost && `https://${clerkHost}`,
]);

const livekitSources = uniq([
  'https://*.livekit.cloud',
  'wss://*.livekit.cloud',
  livekitHost && `https://${livekitHost}`,
  livekitHost && `wss://${livekitHost}`,
]);

// Accept.js: the card form sends card details straight to Authorize.Net.
const authorizeNetSources = [
  'https://js.authorize.net',
  'https://jstest.authorize.net',
  'https://api.authorize.net',
  'https://api2.authorize.net',
  'https://apitest.authorize.net',
];

const csp = {
  'default-src': ["'self'"],
  'script-src': uniq([
    "'self'",
    // Next.js App Router streams RSC payloads via inline <script> tags and the
    // root layout sets the theme pre-paint, so inline scripts are required
    // until a nonce-based setup is introduced.
    "'unsafe-inline'",
    // MediaPipe (LiveKit background blur) compiles WebAssembly.
    "'wasm-unsafe-eval'",
    isDev && "'unsafe-eval'",
    ...clerkSources,
    'https://challenges.cloudflare.com', // Clerk bot protection (Turnstile)
    'https://cdn.jsdelivr.net', // MediaPipe tasks-vision loader
    ...authorizeNetSources,
  ]),
  'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://esm.sh'], // esm.sh: Excalidraw fonts
  'img-src': ["'self'", 'data:', 'blob:', 'https:'],
  'media-src': ["'self'", 'blob:', 'data:', 'https://res.cloudinary.com', 'https://*.amazonaws.com'],
  'connect-src': uniq([
    "'self'",
    ...clerkSources,
    'https://clerk-telemetry.com',
    ...livekitSources,
    'https://res.cloudinary.com',
    'https://*.amazonaws.com',
    'https://cdn.jsdelivr.net',
    'https://storage.googleapis.com', // MediaPipe segmentation model
    'https://esm.sh',
    ...authorizeNetSources,
    adsHost && `${isDev ? 'http' : 'https'}://${adsHost}`, // Ads Manager
    isDev && 'ws:',
  ]),
  'frame-src': uniq(["'self'", 'https://challenges.cloudflare.com', ...clerkSources, ...authorizeNetSources]),
  'worker-src': ["'self'", 'blob:'],
  'frame-ancestors': ["'self'"],
  'form-action': ["'self'", 'mailto:'],
  'base-uri': ["'self'"],
  'object-src': ["'none'"],
};

const cspValue = Object.entries(csp)
  .map(([directive, sources]) => `${directive} ${sources.join(' ')}`)
  .join('; ');

// Shipped as Report-Only first: violations show up in the browser console
// without breaking Clerk / LiveKit / Excalidraw / MediaPipe. After a clean
// soak in production set CSP_ENFORCE=1 at build time to enforce it.
const cspHeaderName =
  process.env.CSP_ENFORCE === '1' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';

const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // SAMEORIGIN keeps /whiteboard-embed embeddable by our own pages; the mobile
  // app loads it as a top-level WebView document, which XFO doesn't affect.
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), autoplay=(self), geolocation=(), usb=(), payment=()',
  },
  { key: cspHeaderName, value: cspValue },
];

const nextConfig = {
  poweredByHeader: false,
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'img.clerk.com',
      },
    ],
  },
  // `npx tsc --noEmit` is clean — type errors now fail the build.
  typescript:
  {
    ignoreBuildErrors: false
  },
  // Keep these server-only packages out of the bundle (they're required at
  // runtime instead). instrumentation.ts is stable since Next 15, so the old
  // `experimental.instrumentationHook` flag is gone.
  serverExternalPackages: ['mongoose', 'livekit-server-sdk'],
  experimental: {
    // With middleware present Next buffers request bodies, 10 MB by default.
    // Song uploads allow 50 MB (chat files 25 MB); nginx client_max_body_size
    // must allow the same.
    proxyClientMaxBodySize: '55mb',
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        // iOS fetches this extension-less file and requires a JSON content type.
        source: '/.well-known/apple-app-site-association',
        headers: [{ key: 'Content-Type', value: 'application/json' }],
      },
    ];
  },
  // The instrumentation hook pulls in lib/idleSweep.js (→ mongoose +
  // livekit-server-sdk), which reference Node built-ins (os, node:crypto) that
  // webpack can't bundle. serverExternalPackages didn't reach the instrumentation
  // compile pass on Next 14; kept as a belt-and-braces guard for the webpack
  // server build (dev/build run with --webpack) — webpack then leaves them as runtime require()s.
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = [...(config.externals || []), 'mongoose', 'livekit-server-sdk'];
    }
    return config;
  }

};

export default nextConfig;
