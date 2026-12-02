import { defineConfig } from 'vitest/config';

// Developer tools (balance simulation, map printing). Not part of `npm test`.
export default defineConfig({
  test: {
    include: ['scripts/**/*.test.ts'],
    environment: 'node',
    testTimeout: 600_000,
  },
});
