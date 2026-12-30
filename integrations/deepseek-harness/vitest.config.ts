import { defineConfig } from 'vitest/config'

// Keep discovery local when this package is built under the BrainPilot root.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'] },
})
