import { mkdirSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { sourceCommit } from './scripts/sourceCommit.mjs';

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

/** Lists the packages that end up in the bundle, style sheets and fonts included, for scripts/notices.mjs. */
function listPackages(): Plugin {
  const seen = new Set<string>();
  return {
    name: 'list-packages',
    apply: 'build',
    transform(_code, id) {
      const name = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(id.replaceAll('\\', '/'))?.[1];
      if (name) seen.add(name);
    },
    closeBundle() {
      mkdirSync('dist', { recursive: true });
      writeFileSync('dist/webview-packages.json', JSON.stringify([...seen].sort()) + '\n');
    },
  };
}

// The webview is a plain React app. Fixed file names let the extension host
// reference the bundle without reading a manifest.
export default defineConfig({
  root: 'src/webview',
  base: './',
  define: { __ICD_COMMIT__: JSON.stringify(sourceCommit()) },
  plugins: [neededFonts(), listPackages(), react()],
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
