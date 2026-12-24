import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The extension host's own module only exists inside VS Code: the tests that need it get this stand-in.
  resolve: { alias: { vscode: fileURLToPath(new URL('./test/vscodeStub.ts', import.meta.url)) } },
  test: { environment: 'jsdom', include: ['test/**/*.test.{ts,tsx}'], css: false, setupFiles: ['test/setup.ts'],
    // The Windows computers of CI take several times as long as a desk computer.
    testTimeout: process.env.CI ? 30_000 : 5_000 },
});
