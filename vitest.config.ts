import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  test: {
    environment: "node",
    // Service-layer tests (tests/*.service.test.ts) need mongodb-memory-server,
    // which requires the node environment. Component tests (**/*.test.tsx)
    // need a DOM, provided by jsdom. Keeping both in one config/run avoids a
    // second test command to remember.
    environmentMatchGlobs: [["**/*.test.tsx", "jsdom"]],
    globals: true,
    // Phase I-6: contracts/ is the Solidity workspace (forge test); its installed libraries carry their own JS tests.
    // Phase I-8: scripts/ holds live runs on the test networks (npm run p2p:devnet -- live), never part of npm test.
    exclude: ["**/node_modules/**", "contracts/**", ...(process.env.P2P_LIVE === "1" ? [] : ["scripts/**"])],
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
