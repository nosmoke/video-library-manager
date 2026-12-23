import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/ui/test/**/*.test.{ts,tsx}", "scripts/*.test.ts"],
  },
});
