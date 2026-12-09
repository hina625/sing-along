// Runs before every test file, before any route module is imported.
import { vi, inject, beforeAll, afterAll, beforeEach } from 'vitest';

// ---- Environment: in-memory DB only, test-only secrets ------------------
const uri = inject('mongoUri');
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) {
  throw new Error(`Refusing to run tests against a non-local database: ${uri}`);
}
process.env.DB_URL = uri;
process.env.LIVEKIT_API_KEY = 'test_lk_key';
process.env.LIVEKIT_API_SECRET = 'test_lk_secret_test_lk_secret_123456';
process.env.LIVEKIT_URL = 'wss://test.invalid';
process.env.NEXT_PUBLIC_LIVEKIT_URL = 'wss://test.invalid';
process.env.CRON_SECRET = 'test_cron_secret';
process.env.AUTHORIZENET_API_LOGIN_ID = 'test';
process.env.AUTHORIZENET_TRANSACTION_KEY = 'test';
process.env.NEXT_PUBLIC_BASE_URL = 'http://localhost:3000';
delete process.env.OPEN_AI_API_KEY;
delete process.env.STRIPE_SECRET_KEY;

// ---- Clerk: identity comes from the `x-test-user` header ------------------
vi.mock('@clerk/nextjs/server', () => {
  const getAuth = (req) => ({ userId: req?.headers?.get?.('x-test-user') || null });
  const user = (id) => ({
    id, firstName: 'Test', lastName: 'User', imageUrl: '',
    emailAddresses: [{ id: 'e1', emailAddress: `${id}@example.test` }],
    primaryEmailAddressId: 'e1',
  });
  const client = {
    users: {
      getUser: vi.fn(async (id) => user(id)),
      getUserList: vi.fn(async () => ({ data: [], totalCount: 0 })),
    },
  };
  // Clerk v6: `clerkClient` is an async function (`(await clerkClient()).users`).
  // The same `users` mocks are also exposed on the function itself so tests can
  // stub them as `clerkClient.users.getUser.mockResolvedValueOnce(...)`.
  const clerkClient = Object.assign(async () => client, client);
  const auth = Object.assign(async () => ({ userId: null }), { protect: async () => ({ userId: null }) });
  return {
    getAuth,
    auth,
    currentUser: async () => null,
    clerkClient,
    createClerkClient: () => client,
    clerkMiddleware: () => () => undefined,
    createRouteMatcher: () => () => false,
  };
});

// ---- LiveKit: real token signing/verification, stubbed network clients ----
export const lk = {
  numParticipants: 0,
  liveRooms: [],
  calls: [],
  reset() { this.numParticipants = 0; this.liveRooms = []; this.calls = []; },
};
globalThis.__lk = lk;
vi.mock('livekit-server-sdk', async (orig) => {
  const real = await orig();
  const rec = (name) => async (...args) => { globalThis.__lk.calls.push([name, ...args]); return {}; };
  class RoomServiceClient {
    async listRooms(names) {
      globalThis.__lk.calls.push(['listRooms', names]);
      const list = names && names.length ? names : globalThis.__lk.liveRooms;
      return list.map((n) => ({ name: n, numParticipants: globalThis.__lk.numParticipants }));
    }
    async listParticipants() { return []; }
    async getParticipant(room, identity) { return { identity, tracks: [] }; }
    mutePublishedTrack = rec('mutePublishedTrack');
    removeParticipant = rec('removeParticipant');
    updateParticipant = rec('updateParticipant');
    sendData = rec('sendData');
    deleteRoom = rec('deleteRoom');
    createRoom = rec('createRoom');
    updateRoomMetadata = rec('updateRoomMetadata');
  }
  class EgressClient {
    startRoomCompositeEgress = async (...a) => { globalThis.__lk.calls.push(['startRoomCompositeEgress', ...a]); return { egressId: 'eg_test' }; };
    stopEgress = rec('stopEgress');
    listEgress = async () => [];
  }
  return { ...real, RoomServiceClient, EgressClient };
});

// ---- Cloudinary ------------------------------------------------------------
vi.mock('cloudinary', () => {
  const uploader = {
    upload: vi.fn(async () => ({ secure_url: 'https://res.cloudinary.test/x', public_id: 'x', bytes: 10 })),
    upload_stream: vi.fn((opts, cb) => {
      const { Writable } = require('node:stream');
      return new Writable({
        write(_c, _e, next) { next(); },
        final(done) { cb(null, { secure_url: 'https://res.cloudinary.test/f', public_id: 'f', bytes: 10, resource_type: 'raw' }); done(); },
      });
    }),
    destroy: vi.fn(async () => ({ result: 'ok' })),
  };
  const api = { resource: vi.fn(async () => ({ bytes: 10 })), delete_resources: vi.fn(async () => ({})) };
  const v2 = { config: vi.fn(), uploader, api, url: () => 'https://res.cloudinary.test/u' };
  return { default: { v2, ...v2 }, v2 };
});

// ---- Email -----------------------------------------------------------------
vi.mock('nodemailer', () => {
  const sendMail = vi.fn(async () => ({ messageId: 'm' }));
  const createTransport = () => ({ sendMail, verify: async () => true });
  return { createTransport, default: { createTransport } };
});

// ---- Authorize.Net: no network. Tests set the next response. ---------------
// `next` answers every call; or set `handler(controllerName, req)` to answer per call type.
// `log` records every call as { name, req }.
export const anet = {
  next: null, calls: 0, log: [], handler: null,
  reset() { this.next = null; this.calls = 0; this.log = []; this.handler = null; this.lastReq = null; },
};
globalThis.__anet = anet;
vi.mock('authorizenet', async (orig) => {
  const real = await orig();
  const mk = (name) => class {
    constructor(req) { this.req = req; }
    setEnvironment(env) { this.env = env; }
    execute(cb) {
      const a = globalThis.__anet;
      a.calls += 1;
      a.log.push({ name, req: this.req, env: this.env });
      if (name === 'CreateTransactionController') a.lastReq = this.req;
      this._resp = a.handler ? a.handler(name, this.req) : a.next;
      setTimeout(cb, 0);
    }
    getResponse() { return this._resp; }
  };
  const APIControllers = new Proxy({}, { get: (_t, name) => mk(String(name)) });
  const base = { ...(real.default || {}), ...real };
  delete base.default;
  return { ...base, APIControllers, default: { ...base, APIControllers } };
});

// ---- DB lifecycle ------------------------------------------------------------
import mongoose from 'mongoose';

// Dynamic import: static imports are hoisted above the env assignments, and
// connnectDB reads DB_URL at module load.
beforeAll(async () => {
  const { default: connectDB } = await import('@/lib/connnectDB');
  await connectDB();
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(mongoose.connection.client?.s?.url || uri)) {
    throw new Error('Connected to a non-local database — aborting');
  }
});
beforeEach(async () => {
  lk.reset();
  anet.reset();
  globalThis.__pendingJoins?.clear();
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
  globalThis.__singRateBuckets?.clear?.();
});
afterAll(async () => { /* connection reused across files in the single fork */ });
