// End-to-end meeting flow through the real route handlers: create → knock →
// admit → join → chat → notifications → end → what still works afterwards.
// Also the scheduled-meeting reminder and the waiting-room expiry path.
import { describe, it, expect } from 'vitest';
import { call, route, seed, A, B } from '../helpers.mjs';
import roomModel from '@/lib/roomModel';
import waitingRoomModel from '@/lib/waitingRoomModel';
import notificationModel from '@/lib/notificationModel';

const lkHeader = (token) => ({ 'x-livekit-token': token });

async function createRoom(body = {}) {
  const res = await call(await route('v1/create-room'), 'POST', { user: A, body: { description: 'Sunday Worship', status: 'public', ...body } });
  expect(res.status).toBe(201);
  return res.json.room.room_id;
}

describe('a meeting from start to finish', () => {
  it('guest knocks, host admits, both chat, host ends, history stays readable', async () => {
    await seed();
    const roomId = await createRoom();

    // Public landing info: no host id, no passcode.
    const info = await call(await route('v1/meeting-info'), 'GET', { query: { room_id: roomId } });
    expect(info.status).toBe(200);
    expect(info.json).toMatchObject({ exists: true, title: 'Sunday Worship', hasEnded: false });
    expect(JSON.stringify(info.json)).not.toContain(A);

    // Host gets in without waiting.
    const hostKnock = await call(await route('v1/waiting-room'), 'POST', { user: A, body: { room_id: roomId, displayName: 'Pastor' } });
    expect(hostKnock.json.status).toBe('admitted');

    // Guest knocks and waits; the host is notified.
    const knock = await call(await route('v1/waiting-room'), 'POST', { body: { room_id: roomId, displayName: 'Ada' } });
    expect(knock.status).toBe(200);
    expect(knock.json.status).toBe('waiting');
    const key = knock.json.key;
    expect(await notificationModel.countDocuments({ userId: A })).toBeGreaterThan(0);

    // Guest can't get a token or read chat yet.
    const early = await call(await route('livekit/token'), 'GET', { query: { room: roomId, name: 'Ada', admit_key: key } });
    expect(early.status).toBeGreaterThanOrEqual(400);
    const earlyChat = await call(await route('v1/chat'), 'GET', { query: { roomId }, headers: { 'x-admit-key': key } });
    expect([401, 403]).toContain(earlyChat.status);

    // Host sees the guest in the list and admits.
    const list = await call(await route('v1/waiting-room'), 'GET', { user: A, query: { room_id: roomId, host: '1' } });
    expect(list.json.entries.map((e) => e.displayName)).toContain('Ada');
    const outsiderList = await call(await route('v1/waiting-room'), 'GET', { user: B, query: { room_id: roomId, host: '1' } });
    expect(outsiderList.status).toBe(403);
    const admit = await call(await route('v1/waiting-room/decision'), 'POST', { user: A, body: { room_id: roomId, key, decision: 'admit' } });
    expect(admit.status).toBe(200);

    // Guest poll flips to admitted and the token is issued.
    const poll = await call(await route('v1/waiting-room'), 'GET', { query: { room_id: roomId, key } });
    expect(poll.json.status).toBe('admitted');
    const tok = await call(await route('livekit/token'), 'GET', { query: { room: roomId, name: 'Ada', admit_key: key } });
    expect(tok.status).toBe(200);
    expect(tok.json.isHost).toBe(false);
    const guestToken = tok.json.token;

    // Chat both ways; sender name comes from the token, not the body.
    const g = await call(await route('v1/chat'), 'POST', {
      headers: lkHeader(guestToken), body: { roomId, content: 'Hallelujah!', senderName: 'Pastor (fake)' },
    });
    expect(g.status).toBe(201);
    expect(g.json.message.senderName).toBe('Ada');
    const h = await call(await route('v1/chat'), 'POST', { user: A, body: { roomId, content: 'Welcome Ada' } });
    expect(h.status).toBe(201);

    // Strangers can't post or read; foreign attachment URLs are refused.
    expect([401, 403]).toContain((await call(await route('v1/chat'), 'POST', { body: { roomId, content: 'spam' } })).status);
    expect([401, 403]).toContain((await call(await route('v1/chat'), 'GET', { user: B, query: { roomId } })).status);
    const evil = await call(await route('v1/chat'), 'POST', {
      headers: lkHeader(guestToken), body: { roomId, fileUrl: 'https://evil.example/x.exe', fileName: 'x.exe' },
    });
    expect(evil.status).toBe(400);

    const history = await call(await route('v1/chat'), 'GET', { query: { roomId }, headers: lkHeader(guestToken) });
    expect(history.status).toBe(200);
    expect(history.json.messages.map((m) => m.content)).toEqual(['Hallelujah!', 'Welcome Ada']);

    // Activity heartbeat from a participant keeps the room alive.
    const beat = await call(await route('v1/meeting/activity'), 'POST', { body: { room: roomId, token: guestToken } });
    expect(beat.status).toBe(200);
    const fakeBeat = await call(await route('v1/meeting/activity'), 'POST', { body: { room: roomId, token: 'nope' } });
    expect(fakeBeat.status).toBe(401);

    // Host ends the meeting for everyone.
    globalThis.__lk.liveRooms = [roomId];
    const end = await call(await route('livekit/moderate'), 'POST', { user: A, body: { action: 'end', room: roomId } });
    expect(end.status).toBe(200);
    const ended = await roomModel.findOne({ room_id: roomId }).lean();
    expect(ended.endedReason).toBe('host');

    // After the end: no new knocks, no new tokens, no new messages...
    const lateKnock = await call(await route('v1/waiting-room'), 'POST', { body: { room_id: roomId, displayName: 'Late' } });
    expect(lateKnock.status).toBe(410);
    const lateTok = await call(await route('livekit/token'), 'GET', { query: { room: roomId, name: 'Ada', admit_key: key } });
    expect(lateTok.status).toBe(410);
    const lateChat = await call(await route('v1/chat'), 'POST', { headers: lkHeader(guestToken), body: { roomId, content: 'still here?' } });
    expect(lateChat.status).toBeGreaterThanOrEqual(400);
    const deadBeat = await call(await route('v1/meeting/activity'), 'POST', { body: { room: roomId, token: guestToken, presence: false } });
    expect([200, 404]).toContain(deadBeat.status);
    expect((await roomModel.findOne({ room_id: roomId }).lean()).endedReason).toBe('host');

    // ...but the host can still read the chat history, and the landing page says it ended.
    const after = await call(await route('v1/chat'), 'GET', { user: A, query: { roomId } });
    expect(after.status).toBe(200);
    expect(after.json.messages).toHaveLength(2);
    const infoAfter = await call(await route('v1/meeting-info'), 'GET', { query: { room_id: roomId } });
    expect(infoAfter.json.hasEnded).toBe(true);
  });

  it('a denied guest stays out', async () => {
    await seed();
    const roomId = await createRoom();
    const knock = await call(await route('v1/waiting-room'), 'POST', { body: { room_id: roomId, displayName: 'Mallory' } });
    await call(await route('v1/waiting-room/decision'), 'POST', { user: A, body: { room_id: roomId, key: knock.json.key, decision: 'deny' } });
    const poll = await call(await route('v1/waiting-room'), 'GET', { query: { room_id: roomId, key: knock.json.key } });
    expect(poll.json.status).toBe('denied');
    const tok = await call(await route('livekit/token'), 'GET', { query: { room: roomId, name: 'Mallory', admit_key: knock.json.key } });
    expect(tok.status).toBeGreaterThanOrEqual(400);
  });

  it('an expired waiting entry answers 404 (the page now shows "request expired")', async () => {
    await seed();
    const roomId = await createRoom();
    const knock = await call(await route('v1/waiting-room'), 'POST', { body: { room_id: roomId, displayName: 'Slow' } });
    await waitingRoomModel.deleteOne({ key: knock.json.key }); // what the TTL index does after an hour
    const poll = await call(await route('v1/waiting-room'), 'GET', { query: { room_id: roomId, key: knock.json.key } });
    expect(poll.status).toBe(404);
  });

  it('passcode rooms refuse a wrong code and never return the code in listings', async () => {
    await seed();
    const roomId = await createRoom({ passcodeEnabled: true, passcode: '424242' });
    const none = await call(await route('v1/waiting-room'), 'POST', { body: { room_id: roomId, displayName: 'X' } });
    expect(none.json.code).toBe('passcode_required');
    const wrong = await call(await route('v1/waiting-room'), 'POST', { body: { room_id: roomId, displayName: 'X', passcode: '111111' } });
    expect(wrong.json.code).toBe('passcode_invalid');
    const right = await call(await route('v1/waiting-room'), 'POST', { body: { room_id: roomId, displayName: 'X', passcode: '424242' } });
    expect(right.status).toBe(200);

    const mine = await call(await route('v1/get-rooms'), 'GET', { user: A });
    const pub = await call(await route('v1/get-rooms'), 'GET', { query: { public: 'true' } });
    expect(JSON.stringify(mine.json)).not.toContain('424242');
    expect(JSON.stringify(pub.json)).not.toContain('424242');
    expect(mine.json.rooms.find((r) => r.room_id === roomId)?.hasPasscode).toBe(true);
  });
});

describe('my data: meetings list and notifications', () => {
  it('lists only my own rooms, and I can only mark my own notifications read', async () => {
    await seed();
    await createRoom();
    await roomModel.create({ room_id: 'someone-elses', user_id: B });
    const mine = await call(await route('v1/get-rooms'), 'GET', { user: A, query: { user_id: B } });
    expect(mine.status).toBe(200);
    expect(mine.json.rooms.every((r) => r.user_id === A)).toBe(true);
    expect((await call(await route('v1/get-rooms'), 'GET', {})).status).toBe(401);

    const n = await notificationModel.create({ userId: A, type: 'system', title: 'hi' });
    const other = await call(await route('v1/notifications'), 'PATCH', { user: B, body: { id: String(n._id) } });
    expect(other.status).toBe(404);
    const list = await call(await route('v1/notifications'), 'GET', { user: A });
    expect(list.json.unreadCount).toBe(1);
    await call(await route('v1/notifications'), 'PATCH', { user: A, body: { markAllRead: true } });
    expect((await call(await route('v1/notifications'), 'GET', { user: A })).json.unreadCount).toBe(0);
  });
});

describe('scheduled meeting reminders', () => {
  it('notifies the host once, about 10 minutes before the start', async () => {
    const { sendUpcomingReminders } = await import('@/lib/upcomingReminders');
    await roomModel.create({ room_id: 'soon', user_id: A, isSchedule: true, scheduleTime: new Date(Date.now() + 8 * 60000), description: 'Choir' });
    await roomModel.create({ room_id: 'later', user_id: A, isSchedule: true, scheduleTime: new Date(Date.now() + 3 * 3600000) });
    const first = await sendUpcomingReminders(10);
    const second = await sendUpcomingReminders(10);
    expect(first.sent).toBe(1);
    expect(second.sent).toBe(0);
    const n = await notificationModel.find({ userId: A }).lean();
    expect(n).toHaveLength(1);
    expect(n[0].link).toBe('/dashboard/beforemeet/soon');
  });

  it('the cron route still works with the header secret and refuses without it', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    try {
      const mod = await route('v1/notifications/check-upcoming');
      expect((await call(mod, 'GET', {})).status).toBe(403);
      const ok = await call(mod, 'GET', { headers: { 'x-cron-secret': 'cron-test-secret' } });
      expect(ok.status).toBe(200);
      expect(ok.json).toMatchObject({ success: true, scanned: 0, sent: 0 });
    } finally {
      delete process.env.CRON_SECRET;
    }
  });
});
