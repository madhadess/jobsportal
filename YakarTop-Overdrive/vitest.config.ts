import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'packages/**/src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    reporters: ['default', 'json'],
    outputFile: { json: 'tests/reports/unit-results.json' },
  },
});
