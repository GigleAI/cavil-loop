import { defineConfig } from 'vitest/config';

// GitHub#778: the real app on a device (test/device): needs a built app, so not part of `npm test`.
export default defineConfig({
  test: {
    include: ['test/device/**/*.test.ts'],
    environment: 'node',
    testTimeout: 600_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
