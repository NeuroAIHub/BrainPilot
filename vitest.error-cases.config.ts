/// <reference types="vitest" />
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Deterministic regression pack for the 12 real production errors. Kept out of
// the per-package configs so every `npm test` runs it exactly once, with React
// available for the user-visible card assertions.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    include: ["tests/error-regression/**/*.test.{ts,tsx}"],
    globals: true,
    testTimeout: 10_000,
    hookTimeout: 10_000,
  },
});
