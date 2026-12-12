import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    include: ["src/**/*.test.ts", "api/**/*.test.ts"],
    environment: "node",
    setupFiles: ["./src/testing/czechDevice.ts"],
  },
});
