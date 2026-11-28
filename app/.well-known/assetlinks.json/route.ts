// Android App Links verification file, served at /.well-known/assetlinks.json.
// Requires ANDROID_SHA256_CERT_FINGERPRINTS (comma-separated SHA-256 signing
// cert fingerprints, e.g. the Play App Signing key + the upload key) at runtime.
export const dynamic = 'force-dynamic';

const PACKAGE_NAME = 'com.hgsingalong.app';

export function GET() {
  const fingerprints = (process.env.ANDROID_SHA256_CERT_FINGERPRINTS || '')
    .split(',')
    .map((f) => f.trim().toUpperCase())
    .filter(Boolean);

  const body = fingerprints.length
    ? [
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: PACKAGE_NAME,
            sha256_cert_fingerprints: fingerprints,
          },
        },
      ]
    : [];

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
