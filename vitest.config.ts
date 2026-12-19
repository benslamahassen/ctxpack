import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@ctxpack/core/node": new URL("./packages/core/src/node.ts", import.meta.url).pathname,
      "@ctxpack/core": new URL("./packages/core/src/index.ts", import.meta.url).pathname,
    },
  },
  test: {
    environment: "node",
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "scripts/**/*.test.ts"],
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["packages/core/src/**/*.ts"],
      exclude: ["packages/core/src/node.ts"],
      reporter: ["text", "text-summary"],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 75,
        branches: 70,
      },
    },
  },
});
