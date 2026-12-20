import { defineConfig } from "vitest/config";

// The built package in a real browser: pnpm test:e2e, which builds first.
export default defineConfig({
  test: { include: ["test/**/*.e2e.test.ts"], testTimeout: 30_000, hookTimeout: 30_000 },
});
