import { configDefaults, defineConfig } from "vitest/config";

// Browser tests need a real page with sound and run on their own: pnpm test:browser.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "**/*.browser.test.ts", "**/*.e2e.test.ts"] },
});
