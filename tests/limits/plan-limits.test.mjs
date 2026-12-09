// Every plan promise that has a server-side limit is exercised past its limit.
// (These were once "KNOWN GAP" it.fails tests; all gaps are now fixed.)
import { describe, it, expect, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { call, route, A, B } from '../helpers.mjs';
import roomModel from '@/lib/roomModel';
import workspaceModel from '@/lib/workspaceModel';
import workspaceMemberModel from '@/lib/workspaceMemberModel';
import subscriptionModel from '@/lib/userModel';
import songModel from '@/lib/songModel';

const plan = (user_id, subscription, days = 30) =>
  subscriptionModel.create({ user_id, subscription, subscription_expire: new Date(Date.now() + days * 864e5) });

async function workspace(owner, ownerPlan) {
  const W = new mongoose.Types.ObjectId();
  await workspaceModel.create({ _id: W, name: 'W', slug: `w-${W}`, ownerUserId: owner });
  await workspaceMemberModel.create({ workspaceId: W, userId: owner, role: 'admin' });
  if (ownerPlan) await plan(owner, ownerPlan);
  return String(W);
}

describe('participant cap (Starter 25 / Professional 100 / Business 300)', () => {
  beforeEach(async () => {
    await roomModel.create({ room_id: 'open', user_id: A, allowAnyone: true, end_time: null });
  });
  it('Starter: the 26th participant is refused', async () => {
    globalThis.__lk.numParticipants = 25;
    const res = await call(await route('livekit/token'), 'GET', { query: { room: 'open', name: 'guest' } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_capacity');
  });
  it('Starter: the 25th participant is admitted', async () => {
    globalThis.__lk.numParticipants = 24;
    const res = await call(await route('livekit/token'), 'GET', { query: { room: 'open', name: 'guest' } });
    expect(res.status).toBe(200);
  });
  it('Professional: 100 allowed, the 101st refused', async () => {
    await plan(A, 'starter');
    globalThis.__lk.numParticipants = 99;
    expect((await call(await route('livekit/token'), 'GET', { query: { room: 'open', name: 'g' } })).status).toBe(200);
    globalThis.__lk.numParticipants = 100;
    expect((await call(await route('livekit/token'), 'GET', { query: { room: 'open', name: 'g' } })).status).toBe(402);
  });
  it('an expired Business plan falls back to the Starter cap', async () => {
    await plan(A, 'growth', -1);
    globalThis.__lk.numParticipants = 25;
    expect((await call(await route('livekit/token'), 'GET', { query: { room: 'open', name: 'g' } })).status).toBe(402);
  });
  it('cap fails closed when LiveKit cannot be reached (503)', async () => {
    const orig = globalThis.__lk.numParticipants;
    const { RoomServiceClient } = await import('livekit-server-sdk');
    const saved = RoomServiceClient.prototype.listRooms;
    RoomServiceClient.prototype.listRooms = async () => { throw new Error('unreachable'); };
    try {
      const res = await call(await route('livekit/token'), 'GET', { query: { room: 'open', name: 'g' } });
      expect(res.status).toBe(503);
    } finally {
      RoomServiceClient.prototype.listRooms = saved;
      globalThis.__lk.numParticipants = orig;
    }
  });
});

describe('meeting duration (Starter 40 min / paid unlimited)', () => {
  it('Starter meetings get an end time 40 minutes out', async () => {
    const res = await call(await route('v1/create-room'), 'POST', { user: B, body: { room_id: 'm1' } });
    expect(res.status).toBeLessThan(300);
    const room = await roomModel.findOne({ room_id: 'm1' }).lean();
    const mins = (new Date(room.end_time) - Date.now()) / 60000;
    expect(mins).toBeGreaterThan(39);
    expect(mins).toBeLessThanOrEqual(40.1);
  });
  it('paid meetings have no end time', async () => {
    await plan(B, 'starter');
    await call(await route('v1/create-room'), 'POST', { user: B, body: { room_id: 'm2' } });
    const room = await roomModel.findOne({ room_id: 'm2' }).lean();
    expect(room.end_time).toBeNull();
  });
  it('after the end time, new non-host joins are refused', async () => {
    await roomModel.create({ room_id: 'old', user_id: A, allowAnyone: true, end_time: new Date(Date.now() - 60000).toUTCString() });
    const res = await call(await route('livekit/token'), 'GET', { query: { room: 'old', name: 'g' } });
    expect(res.status).toBe(410);
  });
  it('people already in a Starter meeting are disconnected at 40 minutes', async () => {
    await roomModel.create({
      room_id: 'overtime', user_id: A, start_time: new Date(Date.now() - 50 * 60000),
      end_time: new Date(Date.now() - 10 * 60000).toUTCString(), lastActivityAt: new Date(),
    });
    globalThis.__lk.liveRooms = ['overtime']; // still live on LiveKit, people connected
    globalThis.__lk.numParticipants = 5;
    const { runIdleSweep } = await import('@/lib/idleSweep');
    await runIdleSweep();
    const room = await roomModel.findOne({ room_id: 'overtime' }).lean();
    expect(room.endedAt).toBeTruthy();
  });
});

describe('meetings per day (Starter 20)', () => {
  it('the 21st Starter meeting of the day is refused', async () => {
    const today = new Date(); today.setHours(0, 5, 0, 0);
    await roomModel.insertMany(Array.from({ length: 20 }, (_, i) => ({ room_id: `d${i}`, user_id: B, start_time: today, end_time: null })));
    const res = await call(await route('v1/create-room'), 'POST', { user: B, body: { room_id: 'd21' } });
    expect(res.status).toBe(402);
  });
});

describe('workspaces (Starter 1)', () => {
  it('a second workspace on Starter is refused', async () => {
    await workspace(B);
    const res = await call(await route('v1/workspace'), 'POST', { user: B, body: { name: 'Second' } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_workspace_limit');
  });
});

describe('media library and storage', () => {
  const song = () => new File([new Uint8Array(1000)], 'a.mp3', { type: 'audio/mpeg' });
  it('Starter workspace cannot upload songs', async () => {
    const W = await workspace(B);
    const res = await call(await route('v1/songs'), 'POST', { user: B, form: { workspace_id: W, title: 't', file: song() } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_media_library');
  });
  it('Professional workspace at its 50 GB cap cannot upload more', async () => {
    const W = await workspace(B, 'starter');
    await songModel.create({ workspaceId: W, uploaderUserId: B, title: 'big', fileUrl: 'https://x', fileSize: 50 * 1024 ** 3 });
    const res = await call(await route('v1/songs'), 'POST', { user: B, form: { workspace_id: W, title: 't', file: song() } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_storage_full');
  });
  it('Professional workspace under its cap can upload', async () => {
    const W = await workspace(B, 'starter');
    const res = await call(await route('v1/songs'), 'POST', { user: B, form: { workspace_id: W, title: 't', file: song() } });
    expect(res.status).toBe(201);
  });
});

describe('recording', () => {
  it('Starter cannot record', async () => {
    await roomModel.create({ room_id: 'rec', user_id: B, end_time: null });
    const res = await call(await route('livekit/recording'), 'POST', { user: B, body: { action: 'start', room: 'rec' } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_no_recording');
  });
  it('recording quality (SD/HD/Full HD) is passed to LiveKit per plan', async () => {
    process.env.S3_BUCKET = 'b'; process.env.S3_ACCESS_KEY = 'k'; process.env.S3_SECRET_KEY = 's';
    try {
      await plan(B, 'enterprise');
      await roomModel.create({ room_id: 'rec2', user_id: B, end_time: null });
      const res = await call(await route('livekit/recording'), 'POST', { user: B, body: { action: 'start', room: 'rec2' } });
      expect(res.status).toBeLessThan(300);
      const start = globalThis.__lk.calls.find((c) => c[0] === 'startRoomCompositeEgress');
      const opts = start?.[2] || {};
      const { EncodingOptionsPreset } = await import('livekit-server-sdk');
      expect(opts.encodingOptions).toBe(EncodingOptionsPreset.H264_1080P_30);
    } finally {
      delete process.env.S3_BUCKET; delete process.env.S3_ACCESS_KEY; delete process.env.S3_SECRET_KEY;
    }
  });
});

describe('team features', () => {
  it('Starter workspace cannot invite members', async () => {
    const W = await workspace(B);
    const res = await call(await route('v1/workspace/invite'), 'POST', { user: B, body: { workspace_id: W, email: 'x@example.test', role: 'member' } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_member_management');
  });
  it('Professional workspace cannot add a second admin', async () => {
    const W = await workspace(B, 'starter');
    const res = await call(await route('v1/workspace/invite'), 'POST', { user: B, body: { workspace_id: W, email: 'x@example.test', role: 'admin' } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_multiple_admins');
  });
  it('Professional workspace cannot customise role permissions; Business can', async () => {
    const W = await workspace(B, 'starter');
    const rp = { workspace_id: W, rolePermissions: {} };
    const pro = await call(await route('v1/workspace/role-permissions'), 'PATCH', { user: B, body: rp });
    expect(pro.status).toBe(402);
    await subscriptionModel.updateOne({ user_id: B }, { subscription: 'growth' });
    const biz = await call(await route('v1/workspace/role-permissions'), 'PATCH', { user: B, body: rp });
    expect(biz.status).toBe(200);
  });
  it('analytics ("Basic analytics" on Professional+) are withheld on Starter', async () => {
    const W = await workspace(B);
    const res = await call(await route('v1/dashboard-stats'), 'GET', { user: B, query: { workspace_id: W } });
    expect(res.status).toBe(200);
    expect(res.json.analytics).toBe(false);
    expect(res.json.sessionsSeries).toEqual([]);
    expect(res.json.donationsSeries).toEqual([]);
    await subscriptionModel.create({ user_id: B, subscription: 'starter', subscription_expire: new Date(Date.now() + 864e5) });
    const pro = await call(await route('v1/dashboard-stats'), 'GET', { user: B, query: { workspace_id: W } });
    expect(pro.json.analytics).toBe(true);
    expect(pro.json.sessionsSeries.length).toBeGreaterThan(0);
  });
});
