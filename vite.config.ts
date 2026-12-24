import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The webview is a plain React app. Fixed file names let the extension host
// reference the bundle without reading a manifest.
export default defineConfig({
  root: 'src/webview',
  base: './',
  plugins: [react()],
  build: {
    outDir: '../../dist/webview',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/index.js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
