/// <reference types="vitest" />
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Second regression pack: user complaints that never produced a recorded
// runtime error. Kept separate from the per-package suites so root
// `npm test` runs it exactly once, with React available for the
// user-visible component assertions.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    include: ["tests/feedback-regression/**/*.test.{ts,tsx}"],
    globals: true,
    testTimeout: 10_000,
    hookTimeout: 10_000,
  },
});
