import { defineConfig } from 'vitest/config';

// Named .check.ts so the game's own test run, which has no Worker tooling, does not pick them up.
export default defineConfig({ test: { include: ['test/**/*.check.ts'], testTimeout: 20_000, hookTimeout: 60_000 } });
