import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Project } from '../../src/core/model/types';
import { SessionHost } from '../../src/extension/session';
import { checked } from '../../src/storage/checked';
import { inMemory } from '../../src/storage/inMemory';
import { JsonRepository } from '../../src/storage/jsonRepository';
import type { Location } from '../../src/storage/location';

/**
 * The built workbench with a copy of the sample aircraft, in a Chrome of its own, for the pictures of the help pages.
 * It has the real page and the real host behind it, so what is clicked is saved and committed as in the editor.
 * No VS Code is needed.
 */

const SAMPLE = 'samples/puffin-p212';
/** What the page shows for the place of the project and for the user, so that no picture has either of the person who runs this. */
const SHOWN_FOLDER = 'puffin-p212/icd';
const USER = 'Example User';
/** The moment of every picture, in the page and in the host. The clock stands still, so that a time on screen is always the same. */
const TODAY = Date.parse('2027-01-15T09:00:00Z');
/** Makes the clock stand still. Runs here and, as text, in the page. */
function stopClock(at: number) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...of: unknown[]) { super(...(of.length ? of : [at]) as [number]); }
    static now() { return at; }
  } as DateConstructor;
}
const WAIT_MS = 10_000;

const CHROMES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A control, by the words on it. `in`: only inside what this selector finds. `nth`: 0 is the first, -1 the last. */
export interface Where { in?: string; nth?: number; tag?: string }

/** Runs in the page: finds what a person would find, and says by name what is not there. */
const FINDER = `(() => {
  const squeeze = (t) => (t ?? '').replace(/\\s+/g, ' ').trim();
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const label = (e) => {
    const said = e.getAttribute('aria-label') ?? (e.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent).filter(Boolean).join(' ');
    if (said) return squeeze(said);
    if (!e.labels?.length) return squeeze(e.textContent) || e.placeholder || '';
    const copy = e.labels[0].cloneNode(true);
    copy.querySelectorAll('select, textarea, option').forEach((x) => x.remove());
    return squeeze(copy.textContent);
  };
  window.help = {
    squeeze, shown, label,
    find(tag, text, o = {}) {
      const all = [...document.querySelectorAll(o.in ?? 'body')].flatMap((r) => [...r.querySelectorAll(tag)]).filter(shown);
      const exact = all.filter((e) => label(e) === text || squeeze(e.textContent) === text);
      const found = exact.length ? exact : all.filter((e) => label(e).startsWith(text) || squeeze(e.textContent).startsWith(text));
      return found.at(o.nth ?? 0);
    },
  };
})()`;

const CONTROLS = 'button, a, summary, [role=button], [role=tab], [role=option], [role=treeitem], label, input[type=checkbox], input[type=radio], td[tabindex], [role=gridcell]';

export type Workbench = Awaited<ReturnType<typeof openWorkbench>>;

export async function openWorkbench(size = { width: 1200, height: 4000 }) {
  const chromePath = process.env.CHROME ?? CHROMES.find(existsSync);
  if (!chromePath) throw new Error('No Chrome found. Give its path in the variable CHROME.');
  const temp = mkdtempSync(path.join(tmpdir(), 'icd-help-'));
  const cleaning: (() => unknown)[] = [() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 })];
  const close = async () => { for (const c of cleaning.reverse()) await c(); };
  stopClock(TODAY);
  try {
    cpSync(SAMPLE, path.join(temp, 'sample'), { recursive: true });

    const server = createServer((q, a) => {
      const name = new URL(q.url!, 'http://x').pathname;
      if (name === '/') {
        a.setHeader('content-type', 'text/html');
        a.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="assets/index.css"></head><body class="vscode-dark"><div id="root"></div><script type="module" src="assets/index.js"></script></body></html>');
        return;
      }
      const file = path.join('dist/webview', path.normalize(name));
      if (!existsSync(file)) { a.statusCode = 404; a.end(); return; }
      a.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
      a.end(readFileSync(file));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    cleaning.push(() => { server.closeAllConnections(); server.close(); });
    const port = (server.address() as { port: number }).port;

    const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(temp, 'chrome')}`, '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--force-color-profile=srgb', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TZ: 'UTC' } });
    const ended = new Promise((r) => chrome.once('exit', r));
    cleaning.push(async () => { chrome.kill(); await ended; });
    const debugPort = await new Promise<string>((done, failed) => {
      chrome.once('error', failed);
      chrome.once('exit', () => failed(new Error('Chrome ended before it could be used.')));
      chrome.stderr.on('data', (d) => { const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(String(d)); if (m) done(m[1]); });
    });
    const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    const socket = new WebSocket(pages.find((p) => p.type === 'page')!.webSocketDebuggerUrl);
    await new Promise((r) => socket.addEventListener('open', r));

    /** What went wrong in the page or in the host. Any of it stops the pictures. */
    const errors: string[] = [];
    let last = 0;
    const waiting = new Map<number, (m: any) => void>();
    const send = (method: string, params: object = {}) => new Promise<any>((done, failed) => {
      waiting.set(++last, (m) => (m.error ? failed(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
      socket.send(JSON.stringify({ id: last, method, params }));
    });
    const js = async <T = unknown>(expression: string): Promise<T> => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };

    const folder = path.join(temp, 'sample', 'icd');
    const host = new SessionHost((at) => inMemory(checked(new JsonRepository((at as Extract<Location, { kind: 'folder' }>).path))), {
      post: (m) => {
        const told = { ...m, ...('folder' in m && m.folder ? { folder: SHOWN_FOLDER } : {}) };
        js(`window.postMessage(${JSON.stringify(told)}, '*')`).catch((e: Error) => errors.push(e.message));
      },
      ask: async (question) => { errors.push(`The program asks: ${question}`); return undefined; },
      error: (m) => errors.push(m),
      show: () => {},
      reopen: () => {},
    }, { known: USER, need: async () => USER });

    socket.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      else if (m.method === 'Runtime.bindingCalled') {
        const said = JSON.parse(m.params.payload);
        const work = said.type === 'ready' ? host.start({ kind: 'folder', path: folder }) : host.receive(said);
        work.catch((x: Error) => errors.push(x.message));
      }
    });
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Runtime.addBinding', { name: 'toHost' });
    await send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    // The same numbers for new records, and the same day, each time: a picture changes only when the program does.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.acquireVsCodeApi = () => ({ postMessage: (m) => toHost(JSON.stringify(m)) });
      { let n = 7; crypto.getRandomValues = (a) => { for (let i = 0; i < a.length; i++) a[i] = n = (n * 48271) % 2147483647; return a; }; }
      (${stopClock})(${TODAY});
      ${FINDER}` });
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });

    const check = () => { if (errors.length) throw new Error(errors.join('\n')); };
    const until = async <T>(what: string, look: () => Promise<T | undefined>): Promise<T> => {
      for (const end = performance.now() + WAIT_MS; performance.now() < end; await sleep(40)) {
        check();
        const found = await look().catch(() => undefined);
        if (found) return found;
      }
      throw new Error(`Not found in the program: ${what}`);
    };
    const nameOf = (text: string, o: Where) => `"${text}"${o.in ? ` in ${o.in}` : ''}`;
    const args = (tag: string, text: string, o: Where) => [o.tag ?? tag, text, o].map((x) => JSON.stringify(x)).join(', ');
    /** Drawn, and nothing more to come at once. */
    const settle = async () => { await js(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))))`); check(); };

    const click = async (text: string, o: Where = {}) => {
      const at = await until(nameOf(text, o), () => js<{ x: number; y: number } | undefined>(`(() => { const e = help.find(${args(CONTROLS, text, o)}); if (!e || e.disabled || e.getAttribute('aria-disabled') === 'true') return;
        e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 60), y: r.y + Math.min(r.height / 2, 12) }; })()`));
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
      await settle();
    };
    /** Clicks a box or a line of a diagram, by the start of what is said of it. `twice`: a double click, which opens a block. */
    const box = async (said: string, twice = false) => {
      const at = await until(`the box ${said}`, () => js<{ x: number; y: number } | undefined>(`(() => { const e = [...document.querySelectorAll('.work svg g[aria-label]')].find((x) => x.getAttribute('aria-label').startsWith(${JSON.stringify(said)})); if (!e) return;
        e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 20) }; })()`));
      for (const n of twice ? [1, 2] : [1]) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: n });
      await settle();
    };
    /** Types into a field, by the words of its label. */
    const fill = async (label: string, value: string, o: Where = {}) => {
      await until(`the field ${nameOf(label, o)}`, () => js(`(() => { const e = help.find(${args('input, textarea', label, o)}); if (!e || e.disabled || e.readOnly) return false;
        e.scrollIntoView({ block: 'center' }); e.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`));
      await settle();
    };
    /** Chooses in a list, by the start of the words of the choice. */
    const choose = async (label: string, option: string, o: Where = {}) => {
      await until(`"${option}" in the list ${nameOf(label, o)}`, () => js(`(() => { const e = help.find(${args('select', label, o)}); if (!e || e.disabled) return false;
        const all = [...e.options].map((x) => [x, help.squeeze(x.textContent)]); const x = (all.find(([, t]) => t === ${JSON.stringify(option)}) ?? all.find(([, t]) => t.startsWith(${JSON.stringify(option)})))?.[0]; if (!x) return false;
        e.scrollIntoView({ block: 'center' }); e.focus(); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, x.value); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`));
      await settle();
    };
    /** Puts a supplier's file of the sample into the file field of the page, as choosing it in the window of the system does. */
    const giveFile = async (name: string, nth = 0) => {
      await until('a file field', () => js(`document.querySelectorAll('input[type=file]').length > ${nth}`));
      const { result } = await send('Runtime.evaluate', { expression: `document.querySelectorAll('input[type=file]')[${nth}]` });
      await send('DOM.setFileInputFiles', { files: [path.join(temp, 'sample', 'supplier', name)], objectId: result.objectId });
      await settle();
    };
    const key = async (name: 'Enter' | 'Escape' | 'Tab') => {
      const code = { Enter: 13, Escape: 27, Tab: 9 }[name];
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' ? { text: '\r' } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
      await settle();
    };
    /** Waits until the page shows these words. */
    const see = async (text: string, inside = 'body') => { await until(`the text "${text}"`, () => js(`[...document.querySelectorAll(${JSON.stringify(inside)})].some((e) => help.squeeze(e.innerText).includes(${JSON.stringify(text)}))`)); };
    /** The part of the page from the first of these elements to the last, as a PNG of the full width of the page. */
    const picture = async (...parts: string[]) => {
      const clip = await until(parts.join(' and '), () => js<{ x: number; y: number; width: number; height: number } | undefined>(`(() => { document.activeElement?.blur(); scrollTo(0, 0);
        const all = ${JSON.stringify(parts)}.map((p) => { const [css, words] = p.split(' :: '); return [...document.querySelectorAll(css)].filter((e) => help.shown(e) && (!words || help.squeeze(e.innerText).toLowerCase().includes(words.toLowerCase()))).at(-1); });
        if (all.some((e) => !e)) return; const r = all.map((e) => e.getBoundingClientRect()), min = (k) => Math.min(...r.map((x) => x[k])), max = (k) => Math.max(...r.map((x) => x[k]));
        const x = Math.max(0, min('left') - 8), y = Math.max(0, min('top') - 8); return { x, y, width: Math.min(innerWidth, max('right') + 8) - x, height: Math.min(innerHeight, max('bottom') + 4) - y }; })()`));
      await settle();
      return Buffer.from((await send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: size.width / clip.width } })).data, 'base64');
    };

    /** What another person saves meanwhile, in a window of their own on the same folder. */
    const otherPerson = async (edit: (p: Project) => Project) => {
      const theirs = inMemory(checked(new JsonRepository(folder)));
      const at = (await theirs.load())!;
      await theirs.save(edit(at.project), at.revision);
      await settle();
    };

    await until('the project', () => js(`!!document.querySelector('.app')`));
    await js('document.fonts.ready.then(() => 1)');
    await settle();
    return { click, box, fill, choose, giveFile, key, see, picture, js, otherPerson, close };
  } catch (e) {
    await close();
    throw e;
  }
}
