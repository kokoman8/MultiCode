import { defineConfig } from 'vitest/config'

// Tests of the running app. Every file starts its own copy with its own data.
export default defineConfig({
  test: { include: ['tests/e2e/**/*.e2e.ts'], testTimeout: 60_000, hookTimeout: 60_000, maxWorkers: 4, expect: { poll: { timeout: 5000 } }, fileParallelism: true, sequence: { concurrent: false } }
})
