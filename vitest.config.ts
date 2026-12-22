import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const source = (path: string) => fileURLToPath(new URL(`./packages/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      nica: source("nica/src/index.ts"),
      "nica-react": source("nica-react/src/index.tsx"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.{ts,tsx}"],
    restoreMocks: true,
    unstubGlobals: true,
    coverage: { include: ["packages/*/src/**"] },
  },
});
