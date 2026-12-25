import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    // Files in a worker share loaded modules; importing them again per file costs more than the tests.
    isolate: false,
    include: ["src/**/*.test.ts"],
  },
});
