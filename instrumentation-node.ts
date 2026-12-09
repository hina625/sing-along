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

  let running = false;
  const tick = async () => {
    // A slow DB or LiveKit call must not let two sweeps run at once.
    if (running) return;
    running = true;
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
    try {
      // "Starts in 10 minutes" notifications for scheduled meetings.
      const { sendUpcomingReminders } = await import('@/lib/upcomingReminders');
      const r = await sendUpcomingReminders(10);
      if (r.sent) console.log('[reminders]', r);
    } catch (e) {
      console.error('[reminders] failed:', (e as Error)?.message);
    } finally {
      running = false;
    }
  };

  // Don't run at the very instant of boot — let DB/env settle, then every minute.
  setTimeout(() => {
    tick();
    setInterval(tick, IDLE_SWEEP_INTERVAL_MS);
  }, 15_000);

  console.log('[idle-sweep] in-process scheduler started (every 60s)');
  startRenewalSync();
}

const RENEWAL_SYNC_INTERVAL_MS = 60 * 60_000;

/** Hourly: apply automatic plan renewals charged by Authorize.Net (lib/planRenewal.js). */
function startRenewalSync() {
  const g = globalThis as unknown as { __renewalSyncStarted?: boolean };
  if (g.__renewalSyncStarted) return;
  g.__renewalSyncStarted = true;

  const tick = async () => {
    try {
      const { runRenewalSync } = await import('@/lib/planRenewal');
      const result = await runRenewalSync();
      if (result.checked || result.cancelled || result.errors) console.log('[renewal-sync]', result);
    } catch (e) {
      console.error('[renewal-sync] failed:', (e as Error)?.message);
    }
    try {
      // Recurring gifts: record each ARB charge, failure and stop (lib/giftSync.js).
      const { runGiftSync } = await import('@/lib/giftSync');
      const gifts = await runGiftSync();
      if (gifts.checked || gifts.errors) console.log('[gift-sync]', gifts);
    } catch (e) {
      console.error('[gift-sync] failed:', (e as Error)?.message);
    }
  };

  setTimeout(() => {
    tick();
    setInterval(tick, RENEWAL_SYNC_INTERVAL_MS);
  }, 60_000);
  console.log('[renewal-sync] in-process scheduler started (hourly)');
}
