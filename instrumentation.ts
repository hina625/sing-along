/**
 * Next.js instrumentation hook — runs once when the server process starts.
 *
 * On our long-running deploy (`next start` in Docker) this lets the app run its
 * own idle-meeting sweep every minute, with no external cron/scheduler needed.
 * Guards:
 *   - nodejs runtime only (skip the edge runtime where timers/DB aren't viable),
 *   - a module-level flag so HMR / double-registration in dev can't stack
 *     multiple intervals.
 *
 * If you ever deploy serverlessly (where there's no persistent process), this
 * timer simply won't run — fall back to hitting /api/v1/meeting/idle-sweep from
 * an external scheduler instead.
 */
export async function register() {
  // Keep the import INSIDE this `if`: Next compiles this file for the edge
  // runtime too, with NEXT_RUNTIME inlined as 'edge', so the branch (and the
  // Node-only module graph behind it: mongoose, livekit-server-sdk, crypto)
  // is dead-code-eliminated from the edge bundle. An early `return` instead of
  // a wrapping `if` does not get eliminated and breaks the build on 14.2.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startIdleSweep } = await import('./instrumentation-node');
    startIdleSweep();
  }
}
