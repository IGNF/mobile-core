import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

// Unit tests run in Node: they cover the library code without a browser or a device.
// A test file that needs a DOM (an OpenLayers map) starts with `// @vitest-environment jsdom`.
// On GitHub Actions, Vitest adds by itself the errors on the code and the list of the tests in the summary of the run.
export default defineConfig({
  resolve: {
    alias: {
      // Same alias as in the applications: '@/report/ReportManager' is 'src/report/ReportManager.ts'.
      '@': resolve(__dirname, 'src'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // Mocks, spies and stubbed globals are put back after each test, so a test never depends on the previous one.
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text', 'html'],
    },
  },
});
