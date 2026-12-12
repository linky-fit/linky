import { linkyUi } from "@linky-fit/ui/vite";
import react from "@vitejs/plugin-react-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [linkyUi(), react()],
  test: {
    globals: true,
    include: ["api/**/*.test.ts", "src/**/*.test.ts"],
    environment: "node",
  },
});
