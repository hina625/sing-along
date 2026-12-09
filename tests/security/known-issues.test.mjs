// Formerly-open MEDIUM security issues (readiness report #12-14), now fixed.
// Each asserts the secure behaviour.
import { describe, it, expect, beforeEach } from 'vitest';
import { call, seed, route, A, B, M } from '../helpers.mjs';
import prayerRequestModel from '@/lib/prayerRequestModel';
import donationModel from '@/lib/donationModel';
import workspaceMemberModel from '@/lib/workspaceMemberModel';

let W1;
beforeEach(async () => { ({ W1 } = await seed()); });

describe('fixed security gaps', () => {
  it('prayer requests: a room id alone does not reveal its prayer requests', async () => {
    await prayerRequestModel.create({ roomId: 'r1', workspaceId: W1, senderId: A, senderName: 'Sister Mary', content: 'Pray for my surgery', visibility: 'public' });
    const res = await call(await route('v1/prayer-request'), 'GET', { user: B, query: { roomId: 'r1' } });
    expect(JSON.stringify(res.json)).not.toContain('Pray for my surgery');
  });

  it('workspace members: an admin cannot add a user without their consent', async () => {
    const res = await call(await route('v1/workspace/members'), 'POST', { user: A, body: { workspace_id: W1, addUserId: 'user_victim' } });
    expect(await workspaceMemberModel.countDocuments({ userId: 'user_victim' })).toBe(0);
    expect([400, 403]).toContain(res.status);
  });

  it('donations: a member without donations:view does not see donor emails for gifts in rooms they created', async () => {
    await donationModel.create({ amount: 50, workspaceId: W1, hostUserId: M, email: 'donor@example.test', firstName: 'Donor', status: 'succeeded' });
    const res = await call(await route('v1/donations'), 'GET', { user: M });
    expect(JSON.stringify(res.json)).not.toContain('donor@example.test');
  });
});

describe('fixed security gaps: follow-ups', () => {
  it('a participant of the meeting still sees its public prayer requests', async () => {
    const { lkToken } = await import('../helpers.mjs');
    await prayerRequestModel.create({ roomId: 'r1', workspaceId: W1, senderId: A, senderName: 'S', content: 'Public one', visibility: 'public' });
    await prayerRequestModel.create({ roomId: 'r1', workspaceId: W1, senderId: A, senderName: 'S', content: 'Private one', visibility: 'private' });
    const res = await call(await route('v1/prayer-request'), 'GET', {
      user: B, query: { roomId: 'r1' }, headers: { 'X-LiveKit-Token': await lkToken('r1', 'user:user_B_outsider') },
    });
    const text = JSON.stringify(res.json);
    expect(text).toContain('Public one');
    expect(text).not.toContain('Private one');
  });

  it('gifts in a workspace room are attributed to the workspace owner, not the room creator', async () => {
    const roomModel = (await import('@/lib/roomModel')).default;
    await roomModel.create({ room_id: 'mroom', user_id: M, workspaceId: W1, end_time: null });
    const { resolveDonationTarget } = await import('@/lib/donationContext');
    const t = await resolveDonationTarget({ room_id: 'mroom' });
    expect(t.hostUserId).toBe(A);
    expect(String(t.workspaceId)).toBe(String(W1));
  });

  it('the recorded host of a workspace gift cannot cancel the recurring gift without donations:manage', async () => {
    await donationModel.create({ amount: 10, workspaceId: W1, hostUserId: M, email: 'd@example.test', isRecurring: true, subscriptionId: 'sub_ws', status: 'succeeded' });
    const res = await call(await route('v1/donate/recurring'), 'DELETE', { user: M, body: { subscriptionId: 'sub_ws' } });
    expect(res.status).toBe(403);
  });
});
