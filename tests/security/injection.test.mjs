// NoSQL operator injection. Room ids are client-chosen (create-room accepts
// /^[A-Za-z0-9_-]{1,128}$/), so an attacker can own a room named "-", which
// sorts before every real id. Sending `room_id: {"$in": ["-", "<victim>"]}`
// makes the host check load the attacker's room while later writes match the
// victim's rows. Every handler must reject non-string ids and leave the
// victim's data untouched.
import { describe, it, expect, beforeEach } from 'vitest';
import { call, seed, route, A, B } from '../helpers.mjs';
import roomModel from '@/lib/roomModel';
import waitingRoomModel from '@/lib/waitingRoomModel';
import recordingModel from '@/lib/recordingModel';
import breakoutSessionModel from '@/lib/breakoutSessionModel';
import altarCallModel from '@/lib/altarCallModel';

const INJ = { $in: ['-', 'r1'] };

beforeEach(async () => {
  await seed();
  await roomModel.create({ room_id: '-', user_id: B, end_time: null });
});

describe('operator injection on room ids', () => {
  it('waiting-room/policy: attacker cannot bulk-admit the victim room\'s waiting list', async () => {
    const res = await call(await route('v1/waiting-room/policy'), 'POST', { user: B, body: { room_id: INJ, allowAnyone: true } });
    const entry = await waitingRoomModel.findOne({ key: 'k1' }).lean();
    expect(entry.status, `response ${res.status} ${JSON.stringify(res.json)}`).toBe('waiting');
    expect(res.status).toBe(400);
  });

  it('waiting-room/decision: attacker cannot admit themselves into the victim room', async () => {
    const res = await call(await route('v1/waiting-room/decision'), 'POST', { user: B, body: { room_id: INJ, key: 'k1', decision: 'admit' } });
    const entry = await waitingRoomModel.findOne({ key: 'k1' }).lean();
    expect(entry.status, `response ${res.status} ${JSON.stringify(res.json)}`).toBe('waiting');
    expect(res.status).toBe(400);
  });

  it('livekit/moderate remove: attacker cannot kick a participant out of the victim room', async () => {
    await waitingRoomModel.create({ room_id: 'r1', key: 'kx', displayName: 'X', userId: 'user_X', status: 'admitted' });
    const res = await call(await route('livekit/moderate'), 'POST', { user: B, body: { action: 'remove', room: INJ, targetIdentity: 'user:user_X' } });
    const entry = await waitingRoomModel.findOne({ key: 'kx' }).lean();
    expect(entry.status, `response ${res.status} ${JSON.stringify(res.json)}`).toBe('admitted');
    expect(entry.kickedAt).toBeNull();
    expect(res.status).toBe(400);
  });

  it('livekit/moderate end: attacker cannot stop the victim room\'s recording', async () => {
    await recordingModel.create({ roomId: 'r1', hostUserId: A, egressId: 'eg_victim', status: 'recording' });
    const res = await call(await route('livekit/moderate'), 'POST', { user: B, body: { action: 'end', room: INJ } });
    const stopped = globalThis.__lk.calls.filter((c) => c[0] === 'stopEgress').map((c) => c[1]);
    expect(stopped, `response ${res.status}`).not.toContain('eg_victim');
    expect(res.status).toBe(400);
  });

  it('livekit/recording stop: attacker cannot stop the victim room\'s recording', async () => {
    await recordingModel.create({ roomId: 'r1', hostUserId: A, egressId: 'eg_victim', status: 'recording' });
    const res = await call(await route('livekit/recording'), 'POST', { user: B, body: { action: 'stop', room: INJ } });
    const rec = await recordingModel.findOne({ egressId: 'eg_victim' }).lean();
    const stopped = globalThis.__lk.calls.filter((c) => c[0] === 'stopEgress').map((c) => c[1]);
    expect(stopped, `response ${res.status}`).not.toContain('eg_victim');
    expect(rec.status).toBe('recording');
    expect(res.status).toBe(400);
  });

  it('breakout start: attacker cannot read the victim room\'s active breakout session', async () => {
    await breakoutSessionModel.create({ parentRoomId: 'r1', hostUserId: A, status: 'active', groups: [{ index: 1, name: 'Secret group', roomId: 'r1-bo-1' }] });
    const res = await call(await route('v1/breakout'), 'POST', { user: B, body: { action: 'start', parentRoomId: INJ, groups: [{ name: 'g' }] } });
    expect(JSON.stringify(res.json)).not.toContain('Secret group');
    expect(res.status).toBe(400);
  });

  it('altar-call start: non-string roomId is rejected', async () => {
    const res = await call(await route('v1/altar-call'), 'POST', { user: B, body: { action: 'start', roomId: INJ, type: 'prayer', prompt: 'p' } });
    expect(await altarCallModel.countDocuments({ roomId: 'r1' })).toBe(0);
    expect(res.status).toBe(400);
  });

  it('meeting/passcode: attacker cannot change the victim room\'s passcode', async () => {
    const res = await call(await route('v1/meeting/passcode'), 'POST', { user: B, body: { room_id: INJ, passcodeEnabled: true, passcode: 'pwn' } });
    const room = await roomModel.findOne({ room_id: 'r1' }).lean();
    expect(room.passcode).not.toBe('pwn');
    expect(res.status).toBe(400);
  });

  it('send-invitation: non-string room_id is rejected', async () => {
    const res = await call(await route('v1/send-invitation'), 'POST', { user: B, body: { room_id: INJ, emails: ['x@example.test'] } });
    expect(res.status).toBe(400);
  });

  it('id fields that must be ObjectIds reject operator objects (altar-call / breakout PATCH)', async () => {
    const a = await call(await route('v1/altar-call'), 'PATCH', { user: B, body: { id: { $ne: null }, status: 'closed' } });
    const b = await call(await route('v1/breakout'), 'PATCH', { user: B, body: { id: { $ne: null }, status: 'closed' } });
    expect(a.status).toBe(400);
    expect(b.status).toBe(400);
  });
});
