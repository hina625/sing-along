// Plan features that are sold must be enforced: one co-host below Business,
// recording resolution per plan, custom branding only where it is included,
// and the "Powered by" footer on plans that carry it.
import { describe, it, expect } from 'vitest';
import mongoose from 'mongoose';
import { call, route, A, B } from '../helpers.mjs';
import roomModel from '@/lib/roomModel';
import workspaceModel from '@/lib/workspaceModel';
import workspaceMemberModel from '@/lib/workspaceMemberModel';
import subscriptionModel from '@/lib/userModel';

const plan = (user_id, subscription) =>
  subscriptionModel.create({ user_id, subscription, subscription_expire: new Date(Date.now() + 30 * 864e5) });
async function workspace(owner, branding) {
  const W = new mongoose.Types.ObjectId();
  await workspaceModel.create({ _id: W, name: 'W', slug: `w-${W}`, ownerUserId: owner, branding });
  await workspaceMemberModel.create({ workspaceId: W, userId: owner, role: 'admin' });
  return W;
}
const promote = (room, targetIdentity) =>
  route('livekit/moderate').then((m) => call(m, 'POST', { user: A, body: { action: 'promote', room, targetIdentity } }));

describe('multi-host', () => {
  it('Professional allows one co-host at a time', async () => {
    await plan(A, 'starter');
    await roomModel.create({ room_id: 'mh', user_id: A, end_time: null, cohostIdentities: ['user:one'] });
    const res = await promote('mh', 'user:two');
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_multi_host');
    // Re-promoting the existing co-host is fine.
    expect((await promote('mh', 'user:one')).status).toBe(200);
  });
  it('Business allows several co-hosts', async () => {
    await plan(A, 'growth');
    await roomModel.create({ room_id: 'mh2', user_id: A, end_time: null, cohostIdentities: ['user:one'] });
    expect((await promote('mh2', 'user:two')).status).toBe(200);
    const r = await roomModel.findOne({ room_id: 'mh2' }).lean();
    expect(r.cohostIdentities).toEqual(['user:one', 'user:two']);
  });
});

describe('recording quality', () => {
  const start = async (user, room_id) => {
    process.env.S3_BUCKET = 'b'; process.env.S3_ACCESS_KEY = 'k'; process.env.S3_SECRET_KEY = 's';
    try {
      await roomModel.create({ room_id, user_id: user, end_time: null });
      const res = await call(await route('livekit/recording'), 'POST', { user, body: { action: 'start', room: room_id } });
      expect(res.status).toBeLessThan(300);
      return globalThis.__lk.calls.find((c) => c[0] === 'startRoomCompositeEgress')?.[2]?.encodingOptions;
    } finally {
      delete process.env.S3_BUCKET; delete process.env.S3_ACCESS_KEY; delete process.env.S3_SECRET_KEY;
    }
  };
  it('Professional records in SD (480p)', async () => {
    await plan(A, 'starter');
    const enc = await start(A, 'sd');
    expect(enc?.height).toBe(480);
  });
  it('Business records in HD (720p)', async () => {
    await plan(A, 'growth');
    const { EncodingOptionsPreset } = await import('livekit-server-sdk');
    expect(await start(A, 'hd')).toBe(EncodingOptionsPreset.H264_720P_30);
  });
});

describe('custom branding', () => {
  const patch = (user, body) => route('v1/workspace').then((m) => call(m, 'PATCH', { user, body }));
  it('Starter cannot save branding', async () => {
    const W = await workspace(B);
    const res = await patch(B, { id: String(W), branding: { primaryColor: '#112233' } });
    expect(res.status).toBe(402);
    expect(res.json.code).toBe('plan_custom_branding');
  });
  it('Professional can, and bad values are dropped', async () => {
    await plan(B, 'starter');
    const W = await workspace(B);
    const res = await patch(B, { id: String(W), branding: { primaryColor: '#112233', logoUrl: 'javascript:alert(1)', accentColor: 'red' } });
    expect(res.status).toBe(200);
    const ws = await workspaceModel.findById(W).lean();
    expect(ws.branding.primaryColor).toBe('#112233');
    expect(ws.branding.logoUrl).toBeNull();
    expect(ws.branding.accentColor).toBe('#D4AF37');
  });
  it('meetings get the logo only when the owner plan includes branding, and the footer below Business', async () => {
    const logo = { logoUrl: 'https://cdn.example.test/logo.png', primaryColor: '#112233', accentColor: '#445566' };
    const W = await workspace(A, logo);
    await roomModel.create({ room_id: 'br', user_id: A, workspaceId: W, end_time: null });
    const role = () => route('v1/room-role').then((m) => call(m, 'GET', { user: A, query: { room_id: 'br' } }));
    let res = await role();
    expect(res.json.branding).toBeNull();
    expect(res.json.poweredBy).toBe(true);
    await plan(A, 'starter');
    res = await role();
    expect(res.json.branding.logoUrl).toBe(logo.logoUrl);
    expect(res.json.poweredBy).toBe(true);
    await subscriptionModel.updateOne({ user_id: A }, { subscription: 'growth' });
    res = await role();
    expect(res.json.poweredBy).toBe(false);
  });
});
