import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: { passWithNoTests: true },
  resolve: {
    alias: {
      // Point the SDK at its source so tests can resolve and mock it without
      // requiring a prior build of the SDK dist/ folder.
      "@soroban-merkle-airdrop/sdk": path.resolve(
        __dirname,
        "../sdk/src/index.ts"
      ),
    },
  },
});
