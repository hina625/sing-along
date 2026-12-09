// Paid team features stop when the workspace owner's plan lapses or drops,
// without deleting anything: extra admins act as hosts, custom role
// permissions fall back to the defaults, the media library is locked, and
// pending invites can't be accepted past what the plan allows.
import { describe, it, expect } from 'vitest';
import mongoose from 'mongoose';
import { clerkClient } from '@clerk/nextjs/server';
import { call, route, A, B, M } from '../helpers.mjs';
import workspaceModel from '@/lib/workspaceModel';
import workspaceMemberModel from '@/lib/workspaceMemberModel';
import workspaceInvitationModel from '@/lib/workspaceInvitationModel';
import subscriptionModel from '@/lib/userModel';
import songModel from '@/lib/songModel';
import { hasPermission, isWorkspaceAdmin } from '@/lib/permissions';

const plan = (user_id, subscription, days = 30) =>
  subscriptionModel.create({ user_id, subscription, subscription_expire: new Date(Date.now() + days * 864e5) });
async function workspace(extra = {}) {
  const W = new mongoose.Types.ObjectId();
  await workspaceModel.create({ _id: W, name: 'W', slug: `w-${W}`, ownerUserId: A, ...extra });
  await workspaceMemberModel.create({ workspaceId: W, userId: A, role: 'admin' });
  return W;
}

describe('after the owner plan lapses', () => {
  it('a second admin stops acting as admin, and is admin again once the plan is back', async () => {
    const W = await workspace();
    await workspaceMemberModel.create({ workspaceId: W, userId: B, role: 'admin' });
    await plan(A, 'growth', -1); // lapsed Business
    expect(await isWorkspaceAdmin(String(W), B)).toBe(false);
    expect(await isWorkspaceAdmin(String(W), A)).toBe(true); // the owner always is
    const res = await call(await route('v1/workspace/role-permissions'), 'PATCH', { user: B, body: { workspace_id: String(W), rolePermissions: {} } });
    expect(res.status).toBe(403);
    await subscriptionModel.updateOne({ user_id: A }, { subscription_expire: new Date(Date.now() + 864e5) });
    expect(await isWorkspaceAdmin(String(W), B)).toBe(true);
  });

  it('custom role permissions fall back to the defaults', async () => {
    const custom = { member: { donations: { view: true, manage: true } } };
    const W = await workspace({ rolePermissions: custom });
    await workspaceMemberModel.create({ workspaceId: W, userId: M, role: 'member' });
    await plan(A, 'growth');
    expect(await hasPermission({ workspaceId: String(W), userId: M, resource: 'donations', action: 'manage' })).toBe(true);
    await subscriptionModel.updateOne({ user_id: A }, { subscription_expire: new Date(Date.now() - 864e5) });
    expect(await hasPermission({ workspaceId: String(W), userId: M, resource: 'donations', action: 'manage' })).toBe(false);
  });

  it('the media library is locked but kept', async () => {
    const W = await workspace();
    await plan(A, 'starter', -1);
    await songModel.create({ workspaceId: W, title: 'Song', fileUrl: 'https://x.test/s.mp3', uploaderUserId: A });
    const res = await call(await route('v1/songs'), 'GET', { user: A, query: { workspace_id: String(W) } });
    expect(res.status).toBe(200);
    expect(res.json.locked).toBe(true);
    expect(res.json.songs).toEqual([]);
    expect(await songModel.countDocuments({ workspaceId: W })).toBe(1);
  });

  it('a pending invite cannot be accepted once the plan no longer allows members', async () => {
    const W = await workspace();
    await plan(A, 'starter', -1);
    const token = 'a'.repeat(32);
    await workspaceInvitationModel.create({ workspaceId: W, email: `${B}@example.test`, role: 'member', token, invitedByUserId: A, expiresAt: new Date(Date.now() + 864e5) });
    clerkClient.users.getUser.mockResolvedValueOnce({
      id: B, emailAddresses: [{ id: 'e1', emailAddress: `${B}@example.test`, verification: { status: 'verified' } }],
    });
    const res = await call(await route('v1/workspace/invite/accept'), 'POST', { user: B, body: { token } });
    expect(res.status).toBe(402);
    expect(await workspaceMemberModel.countDocuments({ workspaceId: W, userId: B })).toBe(0);
  });
});
