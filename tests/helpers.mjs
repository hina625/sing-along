import { NextRequest } from 'next/server';
import mongoose from 'mongoose';
import { AccessToken } from 'livekit-server-sdk';

import roomModel from '@/lib/roomModel';
import waitingRoomModel from '@/lib/waitingRoomModel';
import workspaceModel from '@/lib/workspaceModel';
import workspaceMemberModel from '@/lib/workspaceMemberModel';
import subscriptionModel from '@/lib/userModel';

export const A = 'user_A_owner';
export const B = 'user_B_outsider';
export const C = 'user_C_other_ws_admin';
export const M = 'user_M_ws_member';

/**
 * Build a request and call a route handler.
 *   await call(mod, 'POST', { user: A, query: {...}, body: {...}, headers: {...}, params: {...} })
 * Returns { status, json }.
 */
export async function call(mod, method, { user, query, body, form, headers = {}, params = {} } = {}) {
  const handler = mod[method];
  if (typeof handler !== 'function') throw new Error(`route has no ${method} handler`);
  const url = new URL('http://localhost:3000/api/test');
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));
  const h = new Headers({ 'x-real-ip': '10.0.0.1', ...headers });
  if (user) h.set('x-test-user', user);
  let reqBody;
  if (form) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(form)) fd.append(k, v);
    reqBody = fd;
  } else if (body !== undefined) {
    reqBody = typeof body === 'string' ? body : JSON.stringify(body);
    h.set('content-type', 'application/json');
  }
  const req = new NextRequest(url, { method, headers: h, body: reqBody });
  const res = await handler(req, { params });
  let json = null;
  try { json = await res.clone().json(); } catch { /* non-JSON */ }
  return { status: res.status, json, res };
}

/** A LiveKit access token for `room`, signed with the test secret. */
export async function lkToken(room, identity = 'guest:tester') {
  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, { identity, name: 'Tester' });
  at.addGrant({ roomJoin: true, room });
  return at.toJwt();
}

/**
 * Standard fixtures:
 *  W1 owned by A (A is admin, M is a plain member); room r1 owned by A in W1,
 *  with one waiting knock (key k1). W2 owned by C. B belongs to nothing.
 */
export async function seed({ plan = 'growth' } = {}) {
  const W1 = new mongoose.Types.ObjectId();
  const W2 = new mongoose.Types.ObjectId();
  await workspaceModel.create([
    { _id: W1, name: 'Grace Church', slug: `grace-${W1}`, ownerUserId: A },
    { _id: W2, name: 'Other', slug: `other-${W2}`, ownerUserId: C },
  ]);
  await workspaceMemberModel.create([
    { workspaceId: W1, userId: A, role: 'admin' },
    { workspaceId: W1, userId: M, role: 'member' },
    { workspaceId: W2, userId: C, role: 'admin' },
  ]);
  await roomModel.create({ room_id: 'r1', user_id: A, workspaceId: W1, end_time: null });
  await waitingRoomModel.create({ room_id: 'r1', key: 'k1', displayName: 'Waiting Guest', status: 'waiting' });
  if (plan && plan !== 'free') {
    await subscriptionModel.create({ user_id: A, subscription: plan, subscription_expire: new Date(Date.now() + 30 * 864e5) });
  }
  return { W1: String(W1), W2: String(W2) };
}

export const DENIED = [401, 403, 404];

/** Load a route module by its path under app/api, e.g. route('v1/notes'). */
export function route(p) {
  const file = `${process.cwd().split('\\').join('/')}/app/api/${p}/route.js`;
  return import(/* @vite-ignore */ file);
}
