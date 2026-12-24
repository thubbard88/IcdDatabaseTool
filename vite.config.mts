import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Keeps only the fonts the webview can use. The font packages list each face again as .woff and .ttf, which a
 * current Chromium never loads, and in scripts the interface is not written in. Those would double the package.
 */
function neededFonts(): Plugin {
  return {
    name: 'needed-fonts',
    enforce: 'pre',
    transform(css, id) {
      if (!/\/(@fontsource|katex)\/.*\.css$/.test(id)) return;
      return css
        .replace(/@font-face\s*{[^}]*-(cyrillic|greek|vietnamese)-[^}]*}/g, '')
        .replace(/,\s*url\([^)]*\.(woff|ttf)\)\s*format\([^)]*\)/g, '');
    },
  };
}

// The webview is a plain React app. Fixed file names let the extension host
// reference the bundle without reading a manifest.
export default defineConfig({
  root: 'src/webview',
  base: './',
  plugins: [neededFonts(), react()],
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
