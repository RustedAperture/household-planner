import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/web/src/**/*.test.ts'],
    // The backup and import tests wait for the disk, which can be slow when something else is using it.
    testTimeout: 60_000,
  },
})
