// Access-control matrix: every non-public API handler is called
//   (1) signed out,
//   (2) as B, a signed-in user with no relation to the resource,
//   (3) as C, admin of a *different* workspace,
// and must refuse (401/403/404). Where cheap, a positive control proves the
// fixture is right (the legitimate owner A gets a 2xx), so a refusal is not
// just a broken request.
import { describe, it, expect, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { call, seed, route, A, B, C, DENIED } from '../helpers.mjs';

import noteModel from '@/lib/noteModel';
import prayerRequestModel from '@/lib/prayerRequestModel';
import songModel from '@/lib/songModel';
import altarCallModel from '@/lib/altarCallModel';
import notificationModel from '@/lib/notificationModel';
import workspaceInvitationModel from '@/lib/workspaceInvitationModel';
import recordingModel from '@/lib/recordingModel';
import breakoutSessionModel from '@/lib/breakoutSessionModel';
import donationModel from '@/lib/donationModel';
import workspaceDailyVerseModel from '@/lib/workspaceDailyVerseModel';

const r = (p) => () => route(p);

let ids;
beforeEach(async () => {
  const { W1, W2 } = await seed();
  const note = await noteModel.create({ roomId: 'r1', workspaceId: W1, authorName: 'A', authorUserId: A, content: 'n' });
  const prayer = await prayerRequestModel.create({ roomId: 'r1', workspaceId: W1, senderId: A, senderName: 'A', content: 'p', visibility: 'private' });
  const song = await songModel.create({ workspaceId: W1, uploaderUserId: A, title: 's', fileUrl: 'https://x/s.mp3' });
  const altar = await altarCallModel.create({ name: 'Altar', roomId: 'r1', hostUserId: A, type: 'prayer', prompt: 'come', status: 'active' }).catch(() => null);
  const notif = await notificationModel.create({ userId: A, type: 'meeting.invite', title: 't' });
  const invite = await workspaceInvitationModel.create({ workspaceId: W1, email: 'b@example.test', token: 'a'.repeat(48), invitedByUserId: A, expiresAt: new Date(Date.now() + 864e5), status: 'pending' });
  await recordingModel.create({ roomId: 'r1', hostUserId: A, workspaceId: W1, egressId: 'eg_1', status: 'recording' });
  const bo = await breakoutSessionModel.create({ parentRoomId: 'r1', workspaceId: W1, hostUserId: A, groups: [], status: 'active' });
  await donationModel.create({ amount: 10, workspaceId: W1, hostUserId: A, email: 'donor@example.test', subscriptionId: 'sub_1', donorUserId: 'someone' });
  const verse = await workspaceDailyVerseModel.create({ workspaceId: W1, reference: 'John 3:16', addedByUserId: A });
  ids = { W1, W2, note: String(note._id), prayer: String(prayer._id), song: String(song._id), altar: altar && String(altar._id), notif: String(notif._id), invite: String(invite._id), bo: String(bo._id), verse: String(verse._id) };
});

// [name, routeLoader, method, (ids) => request options, ownerStatus?]
const CASES = [
  ['livekit/moderate POST', r('livekit/moderate'), 'POST', () => ({ body: { action: 'mute-mic', room: 'r1', targetIdentity: 'guest:x' } })],
  ['livekit/recording POST stop', r('livekit/recording'), 'POST', () => ({ body: { action: 'stop', room: 'r1' } }), 200],
  ['livekit/recording GET workspace', r('livekit/recording'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['livekit/token GET (closed room)', r('livekit/token'), 'GET', () => ({ query: { room: 'r1' } })],
  ['activity GET workspace', r('v1/activity'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['altar-call GET workspace', r('v1/altar-call'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['altar-call POST start', r('v1/altar-call'), 'POST', () => ({ body: { action: 'start', roomId: 'r1', type: 'prayer', prompt: 'p' } })],
  ['altar-call PATCH', r('v1/altar-call'), 'PATCH', (i) => ({ body: { id: i.altar, status: 'closed' } })],
  ['breakout GET', r('v1/breakout'), 'GET', () => ({ query: { parentRoomId: 'r1' } })],
  ['breakout GET workspace', r('v1/breakout'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['breakout POST start', r('v1/breakout'), 'POST', () => ({ body: { action: 'start', parentRoomId: 'r1', groups: [{ name: 'g' }] } })],
  ['breakout PATCH', r('v1/breakout'), 'PATCH', (i) => ({ body: { id: i.bo, status: 'closed' } })],
  ['chat GET', r('v1/chat'), 'GET', () => ({ query: { roomId: 'r1' } })],
  ['chat POST', r('v1/chat'), 'POST', () => ({ body: { roomId: 'r1', content: 'hi' } })],
  ['create-room POST into workspace', r('v1/create-room'), 'POST', (i) => ({ body: { workspaceId: i.W1 } })],
  ['create-room PUT edit', r('v1/create-room'), 'PUT', () => ({ query: { room_id: 'r1' }, body: { action: 'edit', description: 'pwn' } })],
  ['create-room DELETE', r('v1/create-room'), 'DELETE', () => ({ query: { room_id: 'r1' } })],
  ['dashboard-stats GET workspace', r('v1/dashboard-stats'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['donations GET workspace', r('v1/donations'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['donate/recurring DELETE', r('v1/donate/recurring'), 'DELETE', () => ({ body: { subscriptionId: 'sub_1' } })],
  ['files/upload POST', r('v1/files/upload'), 'POST', () => ({ form: { roomId: 'r1', file: new File(['x'], 'a.pdf', { type: 'application/pdf' }) } })],
  ['get-rooms GET workspace', r('v1/get-rooms'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['meeting/activity POST', r('v1/meeting/activity'), 'POST', () => ({ body: { room: 'r1' } })],
  ['meeting/idle-sweep GET (no secret)', r('v1/meeting/idle-sweep'), 'GET', () => ({})],
  ['meeting/passcode POST', r('v1/meeting/passcode'), 'POST', () => ({ body: { room_id: 'r1', passcodeEnabled: true, passcode: '999' } }), 200],
  ['notes GET', r('v1/notes'), 'GET', () => ({ query: { roomId: 'r1' } })],
  ['notes GET workspace', r('v1/notes'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['notes POST', r('v1/notes'), 'POST', () => ({ body: { roomId: 'r1', content: 'x' } })],
  ['notes PATCH', r('v1/notes'), 'PATCH', (i) => ({ body: { id: i.note, pinned: true } })],
  ['notes DELETE', r('v1/notes'), 'DELETE', (i) => ({ body: { id: i.note } })],
  ['notifications/check-upcoming GET', r('v1/notifications/check-upcoming'), 'GET', () => ({ query: { secret: 'wrong' } })],
  ['notifications PATCH (A\'s)', r('v1/notifications'), 'PATCH', (i) => ({ body: { id: i.notif, isRead: true } }), 200],
  ['prayer-request GET workspace', r('v1/prayer-request'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['prayer-request POST', r('v1/prayer-request'), 'POST', () => ({ body: { roomId: 'r1', content: 'x' } })],
  ['prayer-request PATCH', r('v1/prayer-request'), 'PATCH', (i) => ({ body: { id: i.prayer, status: 'prayed', workspaceId: i.W1 } })],
  ['send-invitation POST', r('v1/send-invitation'), 'POST', () => ({ body: { room_id: 'r1', emails: ['x@example.test'] } })],
  ['songs GET', r('v1/songs'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['songs DELETE', r('v1/songs'), 'DELETE', (i) => ({ body: { id: i.song } })],
  ['waiting-room/decision POST', r('v1/waiting-room/decision'), 'POST', () => ({ body: { room_id: 'r1', key: 'k1', decision: 'admit' } }), 200],
  ['waiting-room/policy POST', r('v1/waiting-room/policy'), 'POST', () => ({ body: { room_id: 'r1', allowAnyone: true } }), 200],
  ['waiting-room GET host list', r('v1/waiting-room'), 'GET', () => ({ query: { room_id: 'r1', host: '1' } }), 200],
  ['workspace/daily-verses GET', r('v1/workspace/daily-verses'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['workspace/daily-verses DELETE', r('v1/workspace/daily-verses'), 'DELETE', (i) => ({ query: { workspace_id: i.W1, id: i.verse } })],
  ['workspace/invite GET (tokens)', r('v1/workspace/invite'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['workspace/invite POST', r('v1/workspace/invite'), 'POST', (i) => ({ body: { workspace_id: i.W1, email: 'z@example.test', role: 'member' } })],
  ['workspace/invite DELETE', r('v1/workspace/invite'), 'DELETE', (i) => ({ body: { workspace_id: i.W1, invite_id: i.invite } })],
  ['workspace/members GET', r('v1/workspace/members'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['workspace/members POST', r('v1/workspace/members'), 'POST', (i) => ({ body: { workspace_id: i.W1, addUserId: 'user_victim' } })],
  ['workspace/members PATCH', r('v1/workspace/members'), 'PATCH', (i) => ({ body: { workspace_id: i.W1, targetUserId: A, role: 'member' } })],
  ['workspace/members DELETE', r('v1/workspace/members'), 'DELETE', (i) => ({ body: { workspace_id: i.W1, targetUserId: A } })],
  ['workspace/role-permissions GET', r('v1/workspace/role-permissions'), 'GET', (i) => ({ query: { workspace_id: i.W1 } }), 200],
  ['workspace/role-permissions PATCH', r('v1/workspace/role-permissions'), 'PATCH', (i) => ({ body: { workspace_id: i.W1, rolePermissions: { member: { settings: { manage: true } } } } })],
  ['workspace PATCH', r('v1/workspace'), 'PATCH', (i) => ({ body: { id: i.W1, name: 'pwned' } })],
];

describe('access matrix: refuse callers with no right to the resource', () => {
  for (const [name, load, method, opts, ownerStatus] of CASES) {
    describe(name, () => {
      it('refuses a signed-out caller', async () => {
        const res = await call(await load(), method, { ...opts(ids) });
        expect(DENIED, `${name} signed-out got ${res.status}: ${JSON.stringify(res.json)}`).toContain(res.status);
      });
      it('refuses an unrelated signed-in user (B)', async () => {
        const res = await call(await load(), method, { ...opts(ids), user: B });
        expect(DENIED, `${name} as B got ${res.status}: ${JSON.stringify(res.json)}`).toContain(res.status);
      });
      it('refuses the admin of a different workspace (C)', async () => {
        const res = await call(await load(), method, { ...opts(ids), user: C });
        expect(DENIED, `${name} as C got ${res.status}: ${JSON.stringify(res.json)}`).toContain(res.status);
      });
      if (ownerStatus) {
        it(`allows the owner (A) — positive control (${ownerStatus})`, async () => {
          const res = await call(await load(), method, { ...opts(ids), user: A });
          expect(res.status, `${name} as A: ${JSON.stringify(res.json)}`).toBe(ownerStatus);
        });
      }
    });
  }
});

describe('self-scoped reads never return another user\'s rows', () => {
  it('notifications GET as B does not include A\'s notification', async () => {
    const res = await call(await r('v1/notifications')(), 'GET', { user: B });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.json)).not.toContain(ids.notif);
  });
  it('subscription GET as B reports B\'s plan, not A\'s', async () => {
    const res = await call(await r('v1/subscription')(), 'GET', { user: B });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.json)).not.toMatch(/growth/);
  });
  it('get-rooms GET (own) as B does not include r1', async () => {
    const res = await call(await r('v1/get-rooms')(), 'GET', { user: B });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.json)).not.toContain('"r1"');
  });
  it('public room listing never exposes passcode or creator id', async () => {
    const mod = await r('v1/get-rooms')();
    const roomModel = (await import('@/lib/roomModel')).default;
    await roomModel.create({ room_id: 'pub1', user_id: A, status: 'public', isSchedule: true, scheduleTime: new Date(Date.now() + 864e5), passcode: 'secret123', passcodeEnabled: true });
    const res = await call(mod, 'GET', { query: { public: 'true' } });
    expect(res.status).toBe(200);
    const s = JSON.stringify(res.json);
    expect(s).not.toContain('secret123');
    expect(s).not.toContain(A);
  });
  it('meeting/passcode GET never reveals the passcode to a non-host', async () => {
    const roomModel = (await import('@/lib/roomModel')).default;
    await roomModel.updateOne({ room_id: 'r1' }, { passcode: '4242', passcodeEnabled: true });
    const res = await call(await r('v1/meeting/passcode')(), 'GET', { user: B, query: { room_id: 'r1' } });
    expect(JSON.stringify(res.json)).not.toContain('4242');
  });
});
