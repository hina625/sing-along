// Storage quota: chat uploads count as soon as they're uploaded (not only when
// posted), cover images and recordings count, and deleting a meeting deletes
// its files from Cloudinary.
import { describe, it, expect } from 'vitest';
import cloudinary from 'cloudinary';
import { call, route, B } from '../helpers.mjs';
import roomModel from '@/lib/roomModel';
import messageModel from '@/lib/messageModel';
import recordingModel from '@/lib/recordingModel';
import storageObjectModel from '@/lib/storageObjectModel';

const GB5 = 5 * 1024 * 1024 * 1024; // Starter
const upload = async (roomId) => call(await route('v1/files/upload'), 'POST', {
  user: B, form: { roomId, file: new File([new Uint8Array(100)], 'a.pdf', { type: 'application/pdf' }) },
});

describe('storage quota', () => {
  it('an upload counts immediately, even if it is never posted', async () => {
    await roomModel.create({ room_id: 'st1', user_id: B, end_time: null });
    const res = await upload('st1');
    expect(res.status).toBe(201);
    const row = await storageObjectModel.findOne({ roomId: 'st1' }).lean();
    expect(row).toMatchObject({ billingUserId: B, kind: 'chat', posted: false, bytes: 10 });

    // Fill the rest of the 5 GB with unposted uploads: the next one is refused.
    await storageObjectModel.create({ billingUserId: B, kind: 'chat', roomId: 'st1', bytes: GB5 - 15 });
    expect((await upload('st1')).status).toBe(402);
  });

  it('posted uploads are counted once (by the message), not twice', async () => {
    await roomModel.create({ room_id: 'st2', user_id: B, end_time: null });
    await storageObjectModel.create({ billingUserId: B, kind: 'chat', roomId: 'st2', bytes: GB5 - 500, posted: true });
    await messageModel.create({ roomId: 'st2', senderId: 'host', senderName: 'H', fileUrl: 'https://x.test/a', fileSize: 100 });
    expect((await upload('st2')).status).toBe(201);
  });

  it('recordings count, and a full plan cannot start another', async () => {
    await roomModel.create({ room_id: 'st3', user_id: B, end_time: null });
    await recordingModel.create({ roomId: 'st3', hostUserId: B, billingUserId: B, egressId: 'e1', status: 'completed', sizeBytes: GB5 });
    expect((await upload('st3')).status).toBe(402);
  });

  it('a cover image counts toward storage', async () => {
    const png = `data:image/png;base64,${Buffer.from('x'.repeat(300)).toString('base64')}`;
    const res = await call(await route('v1/create-room'), 'POST', { user: B, body: { image: png } });
    expect(res.status).toBe(201);
    const row = await storageObjectModel.findOne({ kind: 'room_image' }).lean();
    expect(row).toMatchObject({ billingUserId: B, bytes: 10, roomId: res.json.room.room_id });
  });

  it('deleting a meeting deletes its files and stops counting them', async () => {
    process.env.CLOUDINARY_CLOUD_NAME = 'demo';
    try {
      await roomModel.create({ room_id: 'del1', user_id: B, end_time: null, image: { url: 'https://x.test/i', public_id: 'cover1' } });
      await messageModel.create({ roomId: 'del1', senderId: 'h', senderName: 'H', fileSize: 5,
        fileUrl: 'https://res.cloudinary.com/demo/raw/upload/v1/singalong_chat/del1/doc_ab.pdf' });
      await storageObjectModel.create({ billingUserId: B, kind: 'chat', roomId: 'del1', publicId: 'unposted1', resourceType: 'image', bytes: 5 });
      cloudinary.v2.uploader.destroy.mockClear();
      const res = await call(await route('v1/create-room'), 'DELETE', { user: B, query: { room_id: 'del1' } });
      expect(res.status).toBe(200);
      const destroyed = cloudinary.v2.uploader.destroy.mock.calls.map((c) => c[0]).sort();
      expect(destroyed).toEqual(['cover1', 'singalong_chat/del1/doc_ab.pdf', 'unposted1']);
      expect(await storageObjectModel.countDocuments({ roomId: 'del1' })).toBe(0);
    } finally {
      delete process.env.CLOUDINARY_CLOUD_NAME;
    }
  });
});
