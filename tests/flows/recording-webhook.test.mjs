// LiveKit webhook: signature check, recording status updates arriving in or
// out of order, and the host's "recording ready" notification.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import { call, route, A } from '../helpers.mjs';
import recordingModel from '@/lib/recordingModel';
import notificationModel from '@/lib/notificationModel';

async function signed(event) {
  const body = JSON.stringify(event);
  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
  at.sha256 = createHash('sha256').update(body).digest('base64');
  return { body, headers: { authorization: await at.toJwt(), 'content-type': 'application/webhook+json' } };
}

async function send(event, { tamper = false } = {}) {
  const { body, headers } = await signed(event);
  return call(await route('livekit/webhook'), 'POST', { body: tamper ? body.replace('eg_1', 'eg_2') : body, headers });
}

const egress = (status, extra = {}) => ({
  event: 'egress_updated', id: `ev_${status}_${Math.random()}`, createdAt: '1',
  egressInfo: { egressId: 'eg_1', roomName: 'r1', status, ...extra },
});

describe('LiveKit webhook', () => {
  it('rejects unsigned or tampered bodies', async () => {
    const mod = await route('livekit/webhook');
    expect((await call(mod, 'POST', { body: egress('EGRESS_COMPLETE') })).status).toBe(401);
    expect((await send(egress('EGRESS_COMPLETE'), { tamper: true })).status).toBe(401);
  });

  it('marks the recording finished, stores the file, and tells the host once', async () => {
    await recordingModel.create({ roomId: 'r1', hostUserId: A, egressId: 'eg_1', status: 'recording', title: 'Sunday' });
    expect((await send(egress('EGRESS_ENDING'))).status).toBe(200);
    let r = await recordingModel.findOne({ egressId: 'eg_1' }).lean();
    expect(r.status).toBe('completed');
    expect(r.endedAt).toBeTruthy();

    await send({ ...egress('EGRESS_COMPLETE', {
      fileResults: [{ location: 'https://bucket.s3.amazonaws.com/rec.mp4', size: '2048', duration: '65000000000' }],
    }), event: 'egress_ended' });
    r = await recordingModel.findOne({ egressId: 'eg_1' }).lean();
    expect(r).toMatchObject({ status: 'completed', fileUrl: 'https://bucket.s3.amazonaws.com/rec.mp4', sizeBytes: 2048, durationSec: 65 });
    const ready = await notificationModel.find({ userId: A, type: 'recording.ready' }).lean();
    expect(ready).toHaveLength(1);
  });

  it('a late "active" update never reopens a finished recording', async () => {
    await recordingModel.create({ roomId: 'r1', hostUserId: A, egressId: 'eg_1', status: 'completed', endedAt: new Date() });
    await send(egress('EGRESS_ACTIVE'));
    expect((await recordingModel.findOne({ egressId: 'eg_1' }).lean()).status).toBe('completed');
  });

  it('a failed recording tells the host', async () => {
    await recordingModel.create({ roomId: 'r1', hostUserId: A, egressId: 'eg_1', status: 'recording' });
    await send({ ...egress('EGRESS_FAILED'), event: 'egress_ended' });
    expect((await recordingModel.findOne({ egressId: 'eg_1' }).lean()).status).toBe('failed');
    expect(await notificationModel.countDocuments({ userId: A, type: 'recording.failed' })).toBe(1);
  });
});
