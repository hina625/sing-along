# API security and plan-limit tests

```
npm test
```

Runs every API route handler directly (no server) against an **in-memory
MongoDB** started by `mongodb-memory-server`. The `.env` `DB_URL` is never
used: `tests/setup/setup.mjs` overwrites it and refuses to run against any
non-local database. The first run downloads a MongoDB binary (~100 MB, cached).

External services are stubbed in `tests/setup/setup.mjs`:

| Service | Stub |
|---|---|
| Clerk | caller identity comes from the `x-test-user` request header |
| LiveKit | real token signing; `RoomServiceClient` / `EgressClient` record calls (`globalThis.__lk`) |
| Cloudinary, nodemailer | no-op uploads / emails |
| Authorize.Net | no network; tests set `globalThis.__anet.next` to the gateway response |

## Files

- `security/access-matrix.test.mjs`: every protected handler is called signed-out, as an unrelated user, and as admin of another workspace, and must refuse. Positive controls prove the fixtures are valid.
- `security/injection.test.mjs`: NoSQL operator-injection exploits (`room_id: {"$in": [...]}`) against the waiting room, moderation, recording, breakout, altar call, passcode and invitations.
- `security/known-issues.test.mjs`: confirmed medium issues still open.
- `limits/plan-limits.test.mjs`: each server-enforced plan limit pushed past its limit.
- `limits/payment.test.mjs`: price, plan and beneficiary can't be set by the client; declines grant nothing.

Tests named **KNOWN GAP** / in `known-issues` use `it.fails`: they assert what the
product promises and currently fail. When the gap is fixed, vitest reports
"expected test to fail". Change that test to `it(...)`.

## CI

Any CI runner with Node 20+ works: `npm ci && npm test`. No secrets needed.
