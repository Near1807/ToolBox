import path from 'node:path';
import { defineConfig } from 'vitest/config';

// `vitest run --mode full` (npm run test:full): also the complete renders
// (fullRenderTests in @hub/sdk/testing). `vitest run --mode perf` (npm run
// test:perf): ONLY the time measures (`*.perf.test.ts`), one file at a time,
// apart from the rest (their result depends on the machine's load); the
// other modes skip them.
export default defineConfig(({ mode }) => ({
  resolve: {
    alias: { '@hub/sdk': path.resolve(import.meta.dirname, 'packages/sdk') },
  },
  test: {
    include:
      mode === 'perf'
        ? ['tests/**/*.perf.test.ts', 'modules/**/*.perf.test.ts']
        : ['tests/**/*.test.ts', 'modules/**/*.test.ts'],
    exclude: mode === 'perf' ? ['**/node_modules/**'] : ['**/node_modules/**', '**/*.perf.test.ts'],
    fileParallelism: mode !== 'perf',
    environment: 'node',
    // A test that checks nothing fails (every test makes at least one assertion).
    expect: { requireAssertions: true },
    // Integration tests start real hubs and run FFmpeg: allow for slow CI machines.
    testTimeout: 20_000,
    // The non-regression references were written in UTC (the CI's zone too): the
    // same zone on every machine (Thomas's PC is in Europe/Brussels), so a test
    // gives the same result everywhere. Tests about time zones name theirs.
    env: { TOOLBOX_TEST_FULL: mode === 'full' ? '1' : '', TZ: 'UTC' },
  },
}));
