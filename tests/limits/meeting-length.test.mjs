// Meeting length: free meetings end at their 40-minute limit (with a warning
// first), meetings with no limit need a host check-in every 4 hours, and
// restarting / scheduling can't be used to get around the daily meeting cap.
import { describe, it, expect } from 'vitest';
import { call, route, lkToken, A, B } from '../helpers.mjs';
import roomModel from '@/lib/roomModel';
import subscriptionModel from '@/lib/userModel';

const min = 60000;
const plan = (user_id, subscription) =>
  subscriptionModel.create({ user_id, subscription, subscription_expire: new Date(Date.now() + 30 * 864e5) });
const sweep = async () => (await import('@/lib/idleSweep')).runIdleSweep();
const sent = (room) => globalThis.__lk.calls
  .filter((c) => c[0] === 'sendData' && c[1] === room)
  .map((c) => JSON.parse(new TextDecoder().decode(c[2])));
const deleted = (room) => globalThis.__lk.calls.some((c) => c[0] === 'deleteRoom' && c[1] === room);

describe('free plan time limit', () => {
  it('ends a meeting that is past its end time even while people are active', async () => {
    await roomModel.create({
      room_id: 'over', user_id: A, start_time: new Date(Date.now() - 41 * min),
      end_time: new Date(Date.now() - 1 * min).toUTCString(), lastActivityAt: new Date(),
    });
    globalThis.__lk.liveRooms = ['over'];
    await sweep();
    const r = await roomModel.findOne({ room_id: 'over' }).lean();
    expect(r.endedReason).toBe('time_limit');
    expect(deleted('over')).toBe(true);
  });

  it('warns everyone once, about 5 minutes before the end', async () => {
    await roomModel.create({
      room_id: 'soon', user_id: A, start_time: new Date(Date.now() - 36 * min),
      end_time: new Date(Date.now() + 4 * min).toUTCString(), lastActivityAt: new Date(),
    });
    globalThis.__lk.liveRooms = ['soon'];
    await sweep();
    await sweep();
    const warnings = sent('soon').filter((m) => m.type === 'time:warning');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].minutesLeft).toBe(4);
    expect((await roomModel.findOne({ room_id: 'soon' }).lean()).endedAt).toBeNull();
  });

  it('does not end the meeting when the host upgraded mid-meeting', async () => {
    await plan(A, 'starter');
    await roomModel.create({
      room_id: 'upg', user_id: A, start_time: new Date(Date.now() - 41 * min),
      end_time: new Date(Date.now() - 1 * min).toUTCString(), lastActivityAt: new Date(),
    });
    globalThis.__lk.liveRooms = ['upg'];
    await sweep();
    const r = await roomModel.findOne({ room_id: 'upg' }).lean();
    expect(r.endedAt).toBeNull();
    expect(r.end_time).toBeNull();
  });

  it('a guest cannot rejoin after the time-limit end', async () => {
    await roomModel.create({ room_id: 'tl', user_id: A, allowAnyone: true, end_time: null, endedAt: new Date(), endedReason: 'time_limit' });
    const res = await call(await route('livekit/token'), 'GET', { query: { room: 'tl', name: 'g' } });
    expect(res.status).toBe(410);
  });
});

describe('4-hour check-in for meetings with no time limit', () => {
  const longRoom = (room_id, extra = {}) => roomModel.create({
    room_id, user_id: A, start_time: new Date(Date.now() - 4 * 60 * min - min),
    end_time: null, lastActivityAt: new Date(), ...extra,
  });

  it('prompts at 4 hours and ends 10 minutes later with no answer', async () => {
    await plan(A, 'starter');
    await longRoom('long');
    globalThis.__lk.liveRooms = ['long'];
    await sweep();
    expect(sent('long').map((m) => m.type)).toContain('checkin:prompt');
    let r = await roomModel.findOne({ room_id: 'long' }).lean();
    expect(r.endedAt).toBeNull();

    await roomModel.updateOne({ room_id: 'long' }, { checkinPromptedAt: new Date(Date.now() - 11 * min) });
    await sweep();
    r = await roomModel.findOne({ room_id: 'long' }).lean();
    expect(r.endedReason).toBe('checkin');
    expect(deleted('long')).toBe(true);
  });

  it('does not prompt before 4 hours', async () => {
    await plan(A, 'starter');
    await roomModel.create({ room_id: 'short', user_id: A, start_time: new Date(Date.now() - 60 * min), end_time: null, lastActivityAt: new Date() });
    globalThis.__lk.liveRooms = ['short'];
    await sweep();
    expect(sent('short')).toHaveLength(0);
  });

  it('the host answering keeps it running for another 4 hours', async () => {
    await plan(A, 'starter');
    await longRoom('kept', { checkinPromptedAt: new Date(Date.now() - 9 * min) });
    const res = await call(await route('v1/meeting/checkin'), 'POST', { user: A, body: { room_id: 'kept' } });
    expect(res.status).toBe(200);
    const r = await roomModel.findOne({ room_id: 'kept' }).lean();
    expect(r.checkinPromptedAt).toBeNull();
    expect(new Date(r.checkinDueAt).getTime()).toBeGreaterThan(Date.now() + 3.9 * 60 * min);
    expect(sent('kept').map((m) => m.type)).toContain('checkin:ok');

    globalThis.__lk.liveRooms = ['kept'];
    await roomModel.updateOne({ room_id: 'kept' }, { checkinPromptedAt: null });
    await sweep();
    expect((await roomModel.findOne({ room_id: 'kept' }).lean()).endedAt).toBeNull();
  });

  it('a guest cannot answer the check-in', async () => {
    await longRoom('nohost');
    const token = await lkToken('nohost', 'guest:someone');
    const res = await call(await route('v1/meeting/checkin'), 'POST', {
      headers: { 'X-LiveKit-Token': token }, body: { room_id: 'nohost' },
    });
    expect(res.status).toBe(403);
    const signedIn = await call(await route('v1/meeting/checkin'), 'POST', { user: B, body: { room_id: 'nohost' } });
    expect(signedIn.status).toBe(403);
  });
});

describe('restarts and scheduled rooms count toward the daily cap', () => {
  const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

  it('restarting an ended meeting counts as another meeting', async () => {
    const today = new Date(Math.max(startOfDay().getTime() + min, Date.now() - 2 * 60 * min));
    await roomModel.insertMany(Array.from({ length: 19 }, (_, i) => ({ room_id: `x${i}`, user_id: B, start_time: today, end_time: null })));
    await roomModel.create({ room_id: 'again', user_id: B, start_time: today, end_time: null, lastActivityAt: today, endedAt: new Date(), endedReason: 'time_limit' });
    // 20 meetings today already (19 + 'again'): restarting 'again' is the 21st.
    const res = await call(await route('v1/create-room'), 'PUT', { user: B, query: { room_id: 'again' }, body: { action: 'start' } });
    expect(res.status).toBe(402);
  });

  it('each restart is tallied, so restarting one room repeatedly hits the cap', async () => {
    const today = new Date(Math.max(startOfDay().getTime() + min, Date.now() - 2 * 60 * min));
    await roomModel.insertMany(Array.from({ length: 17 }, (_, i) => ({ room_id: `y${i}`, user_id: B, start_time: today, end_time: null })));
    await roomModel.create({ room_id: 'loop', user_id: B, start_time: today, end_time: null });
    const restart = async () => {
      await roomModel.updateOne({ room_id: 'loop' }, { lastActivityAt: new Date(), endedAt: new Date(), endedReason: 'time_limit' });
      return call(await route('v1/create-room'), 'PUT', { user: B, query: { room_id: 'loop' }, body: { action: 'start' } });
    };
    expect((await restart()).status).toBe(200); // 19th
    expect((await restart()).status).toBe(200); // 20th
    expect((await restart()).status).toBe(402); // 21st
  });

  it('re-entering a meeting that is still running keeps its clock', async () => {
    const started = new Date(Date.now() - 10 * min);
    const end = new Date(started.getTime() + 40 * min).toUTCString();
    await roomModel.create({ room_id: 'live', user_id: B, start_time: started, end_time: end, lastActivityAt: new Date() });
    const res = await call(await route('v1/create-room'), 'PUT', { user: B, query: { room_id: 'live' }, body: { action: 'start' } });
    expect(res.status).toBe(200);
    const r = await roomModel.findOne({ room_id: 'live' }).lean();
    expect(r.end_time).toBe(end);
    expect(new Date(r.start_time).getTime()).toBe(started.getTime());
  });

  it('a guest joining first cannot start a scheduled meeting over the cap', async () => {
    const today = new Date(Math.max(startOfDay().getTime() + min, Date.now() - 2 * 60 * min));
    await roomModel.insertMany(Array.from({ length: 20 }, (_, i) => ({ room_id: `z${i}`, user_id: B, start_time: today, end_time: null })));
    await roomModel.create({
      room_id: 'sched', user_id: B, isSchedule: true, scheduleTime: new Date(Date.now() - min),
      start_time: new Date(Date.now() - min), end_time: new Date(Date.now() + 39 * min).toUTCString(), allowAnyone: true,
    });
    const res = await call(await route('livekit/token'), 'GET', { query: { room: 'sched', name: 'early guest' } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_limit');
  });
});

describe('participant cap holds under load', () => {
  it('a burst of joins cannot overshoot the cap before anyone connects', async () => {
    await roomModel.create({ room_id: 'burst', user_id: A, allowAnyone: true, end_time: null });
    globalThis.__lk.numParticipants = 20; // Starter cap 25
    const codes = [];
    for (let i = 0; i < 8; i++) {
      codes.push((await call(await route('livekit/token'), 'GET', { query: { room: 'burst', name: `g${i}` } })).status);
    }
    expect(codes.filter((c) => c === 200)).toHaveLength(5);
    expect(codes.filter((c) => c === 402)).toHaveLength(3);
  });

  it('creates the LiveKit room with maxParticipants so LiveKit enforces the cap too', async () => {
    await roomModel.create({ room_id: 'maxp', user_id: A, allowAnyone: true, end_time: null });
    await call(await route('livekit/token'), 'GET', { query: { room: 'maxp', name: 'g' } });
    const created = globalThis.__lk.calls.find((c) => c[0] === 'createRoom');
    expect(created?.[1]).toMatchObject({ name: 'maxp', maxParticipants: 27 });
  });

  it("a member's room in a paid workspace gets the owner's cap", async () => {
    const mongoose = (await import('mongoose')).default;
    const workspaceModel = (await import('@/lib/workspaceModel')).default;
    const W = new mongoose.Types.ObjectId();
    await workspaceModel.create({ _id: W, name: 'W', slug: `w-${W}`, ownerUserId: A });
    await plan(A, 'starter'); // owner pays for Professional (100)
    await roomModel.create({ room_id: 'wsroom', user_id: B, workspaceId: W, allowAnyone: true, end_time: null });
    globalThis.__lk.numParticipants = 50;
    const res = await call(await route('livekit/token'), 'GET', { query: { room: 'wsroom', name: 'g' } });
    expect(res.status).toBe(200);
  });
});
