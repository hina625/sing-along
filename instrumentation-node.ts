// Node-runtime half of instrumentation.ts (see that file for why it's split).
const IDLE_SWEEP_INTERVAL_MS = 60_000;

export function startIdleSweep() {
  // Allow opting out (e.g. when an external scheduler owns the sweep).
  if (process.env.DISABLE_IN_PROCESS_CRON === '1') {
    console.log('[idle-sweep] in-process scheduler disabled via DISABLE_IN_PROCESS_CRON');
    return;
  }

  // Survive dev HMR / accidental double-register.
  const g = globalThis as unknown as { __idleSweepStarted?: boolean };
  if (g.__idleSweepStarted) return;
  g.__idleSweepStarted = true;

  const tick = async () => {
    try {
      // Imported lazily so boot isn't blocked on mongoose / the server SDK.
      const { runIdleSweep } = await import('@/lib/idleSweep');
      const result = await runIdleSweep();
      // Log whenever there's at least one tracked room, so it's clear whether
      // the sweep is seeing your meetings. Silent only when nothing is live.
      if (result.scanned || result.warned || result.ended || result.reaped) {
        console.log('[idle-sweep]', result);
      }
    } catch (e) {
      console.error('[idle-sweep] failed:', (e as Error)?.message);
    }
  };

  // Don't run at the very instant of boot — let DB/env settle, then every minute.
  setTimeout(() => {
    tick();
    setInterval(tick, IDLE_SWEEP_INTERVAL_MS);
  }, 15_000);

  console.log('[idle-sweep] in-process scheduler started (every 60s)');
}
