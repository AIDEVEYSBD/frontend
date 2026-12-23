import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");

// Times are written in the reader's own zone: the tests read them in one zone, wherever they run.
process.env.TZ = "UTC";

export default defineConfig({
  resolve: { alias: { "@": root } },
  test: {
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    environment: "node",
    // The run-time settings a deployment gives the console (lib/site.ts, proxy.ts). A test that needs them unset or
    // changed sets process.env itself and puts it back.
    env: { PUBLIC_ORIGIN: "https://console.saros.test" },
  },
});
