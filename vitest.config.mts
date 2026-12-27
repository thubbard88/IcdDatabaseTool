import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // A commit that is no commit, so that tests can tell the same build from another one.
  define: { __ICD_COMMIT__: JSON.stringify('c'.repeat(40)) },
  // The extension host's own module only exists inside VS Code: the tests that need it get this stand-in.
  resolve: { alias: { vscode: fileURLToPath(new URL('./test/vscodeStub.ts', import.meta.url)) } },
  // Dates are shown in the time zone of the computer, and tests name them: so every computer runs them in the same one.
  test: { env: { TZ: 'UTC' }, environment: 'jsdom', include: ['test/**/*.test.{ts,tsx}'], css: false, setupFiles: ['test/setup.ts'],
    // The Windows computers of CI take several times as long as a desk computer, also for what is set up before a test.
    testTimeout: process.env.CI ? 30_000 : 5_000, hookTimeout: process.env.CI ? 30_000 : 10_000 },
});
