// iOS Universal Links association file, served at
// /.well-known/apple-app-site-association (no extension, application/json).
// Requires APPLE_TEAM_ID (10-char Apple Developer Team ID) at runtime.
export const dynamic = 'force-dynamic';

const BUNDLE_ID = 'com.hgsingalong.app';
const PATHS = ['/meeting/*', '/workspace/invite/*'];

export function GET() {
  const teamId = (process.env.APPLE_TEAM_ID || '').trim();
  const appIds = teamId ? [`${teamId}.${BUNDLE_ID}`] : [];

  const body = {
    applinks: {
      apps: [],
      details: appIds.length
        ? [
            {
              // iOS 13+ format
              appIDs: appIds,
              components: PATHS.map((p) => ({ '/': p })),
              // iOS 12 and earlier format
              appID: appIds[0],
              paths: PATHS,
            },
          ]
        : [],
    },
    webcredentials: { apps: appIds },
  };

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
