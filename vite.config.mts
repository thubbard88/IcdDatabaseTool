import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

/** For `npm run dev` only: gives the page the sample aircraft of samples/, in stored form, as it cannot read files. Read again at each reload. */
function sampleForDev(): Plugin {
  const FOLDER = new URL('./samples/puffin-p212/icd/', import.meta.url);
  return {
    name: 'sample-for-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/sample-aircraft.json', (_request, answer, next) => {
        void (async () => {
          const names = (readdirSync(FOLDER, { recursive: true }) as string[]).filter((f) => f.endsWith('.json')).map((f) => f.replaceAll('\\', '/'));
          const files = Object.fromEntries(names.map((f) => [f, readFileSync(new URL(f, FOLDER), 'utf8')]));
          const { fromFiles } = await server.ssrLoadModule(fileURLToPath(new URL('./src/storage/jsonFiles.ts', import.meta.url)));
          answer.setHeader('content-type', 'application/json');
          answer.end(JSON.stringify(fromFiles(files)));
        })().catch(next);
      });
    },
  };
}

// The webview is a plain React app. Fixed file names let the extension host
// reference the bundle without reading a manifest.
export default defineConfig({
  root: 'src/webview',
  base: './',
  define: { __ICD_COMMIT__: JSON.stringify(sourceCommit()) },
  plugins: [neededFonts(), listPackages(), sampleForDev(), react()],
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
