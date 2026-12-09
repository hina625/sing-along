import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

// API security + plan-limit tests. They run route handlers directly against an
// in-memory MongoDB (never the DB_URL in .env) with Clerk, LiveKit, Cloudinary,
// Authorize.Net and SMTP stubbed. See tests/README.md.
export default defineConfig({
  resolve: { alias: { '@': root } },
  test: {
    include: ['tests/**/*.test.mjs'],
    environment: 'node',
    globalSetup: ['tests/setup/globalSetup.mjs'],
    setupFiles: ['tests/setup/setup.mjs'],
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000,
  },
});
