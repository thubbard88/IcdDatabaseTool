// Drives the packaged extension in a throwaway VS Code profile, on Windows, macOS or Linux. Your own profile is not touched.
//   npm run smoke -- [editor] [vsix] [output folder]
// editor: "minimum" (the oldest that engines.vscode in package.json allows), "stable", a version such as 1.90.0, or the
//   path of an installed macOS app such as "/Applications/Visual Studio Code.app", or on Linux of the program of an editor
//   made from VS Code, with its command line in bin/ beside it. A version is downloaded to .vscode-test/ once.
// vsix: the package "npm run package" wrote, unless named.
// output folder: a new temporary folder unless named. It gets the profile, a sample workspace and the screenshots.
// On a Linux machine without a display: xvfb-run -a npm run smoke
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { downloadAndUnzipVSCode, resolveCliPathFromVSCodeExecutablePath } from '@vscode/test-electron';
const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const [editor = 'stable', vsix = path.join(root, `${manifest.name}-${manifest.version}.vsix`), given] = process.argv.slice(2);
if (!fs.existsSync(vsix)) { console.error(`${vsix} is not there. Run "npm run package" first.`); process.exit(1); }
// Short on purpose: the profile holds a socket, and macOS allows about 100 characters for its path.
const out = given ? path.resolve(given) : fs.mkdtempSync(path.join(os.tmpdir(), 'icd-smoke-'));
const ws = path.join(out, 'workspace');
if (fs.existsSync(ws)) { console.error(`${ws} is left from an earlier run. The test changes its data, so name a new folder.`); process.exit(1); }
// npm and the editor's command line are .cmd files on Windows. Those start only through the shell, which takes one line of text.
const call = (file, args, options) => (process.platform === 'win32'
  ? execFileSync([file, ...args].map((x) => (/^[\w.:\\/-]+$/.test(x) ? x : `"${x}"`)).join(' '), { ...options, shell: true })
  : execFileSync(file, args, options));
call('npm', ['run', '--silent', 'sample-data', '--', path.join(ws, 'icd')], { cwd: root, stdio: 'inherit' });

const app = editor.endsWith('.app') && path.join(editor, 'Contents/MacOS');
const own = !app && path.isAbsolute(editor);
const exe = own ? editor : app ? path.join(app, fs.readdirSync(app)[0])
  : await downloadAndUnzipVSCode({ version: editor === 'minimum' ? manifest.engines.vscode.replace(/^\D+/, '') : editor, cachePath: path.join(root, '.vscode-test') });
// The last one too: without it VS Code 1.151 and later opens what the editors of one person share, in their own profile.
const dirs = ['--user-data-dir', path.join(out, 'u'), '--extensions-dir', path.join(out, 'x'), '--shared-data-dir', path.join(out, 's')];
fs.mkdirSync(path.join(out, 'u/User'), { recursive: true });
fs.writeFileSync(path.join(out, 'u/User/settings.json'), JSON.stringify({ 'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'workbench.startupEditor': 'none', 'window.dialogStyle': 'custom', 'window.restoreWindows': 'all', 'security.workspace.trust.enabled': false, 'icdWorkbench.userName': 'Smoke Test' }));
fs.writeFileSync(path.join(out, 'u/User/keybindings.json'), JSON.stringify([{ key: 'ctrl+shift+f9', command: 'workbench.action.quit' }]));
const cli = own ? path.join(path.dirname(exe), 'bin', path.basename(exe)) : resolveCliPathFromVSCodeExecutablePath(exe);
console.log((own ? 'Editor made from VS Code ' : 'VS Code ') + call(cli, ['--version', ...dirs], { encoding: 'utf8' }).split('\n')[0]);
call(cli, ['--install-extension', vsix, ...dirs], { stdio: ['ignore', 'ignore', 'inherit'] });
const freePort = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
let PORT = await freePort();
// Chromium's own sandbox needs a set-uid helper that an unpacked download does not have.
const linux = process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] : [];
const start = (...what) => spawn(exe, [`--remote-debugging-port=${PORT}`, ...linux, ...dirs, '--skip-welcome', '--skip-release-notes', ...what], { stdio: 'ignore' });
let code = start('--new-window', ws);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 60000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await wait(200); }
  throw new Error('Timed out: ' + what + (last ? ' (' + last.message + ')' : ''));
}
const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
async function connect(t) {
  const s = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => { s.onopen = r; s.onerror = j; });
  let n = 0; const open = new Map();
  s.onmessage = (m) => { const d = JSON.parse(m.data); if (open.has(d.id)) { open.get(d.id)(d); open.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r, j) => {
    // A page that reloads or closes never answers.
    setTimeout(() => j(new Error('No answer to ' + method)), 10000);
    open.set(++n, r); s.send(JSON.stringify({ id: n, method, params }));
  });
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'script failed');
    return result.result.value;
  };
  return { send, run };
}
const done = (x) => console.log('ok   ' + x);
// Twice a list closed or a page came without the focus, just after the start and never again. So a failure tells who had it.
const watchFocus = (w) => {
  const { document } = w;
  const log = (w.__focusLog = []);
  const say = (what) => {
    const e = document.activeElement;
    log.push(`${new Date().toISOString().slice(17, 23)} ${what}, focus ${document.hasFocus()}, on ${e?.tagName} ${(e?.getAttribute('aria-label') ?? e?.textContent ?? '').trim().slice(0, 40)}`);
    if (log.length > 40) log.shift();
  };
  for (const type of ['focus', 'blur']) w.addEventListener(type, () => say(`window ${type}`));
  document.addEventListener('focusin', () => say('focusin'));
};
const focusLogs = [];
try {
  const win = await connect(await until('window', async () => (await targets()).find((t) => t.type === 'page' && t.url.includes('workbench'))));
  // Another window that takes the focus would close the lists of commands, and send the keys somewhere else.
  await win.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await win.run(`(${watchFocus})(globalThis)`);
  focusLogs.push(['editor', () => win.run('__focusLog')]);
  const button = (press) => win.run(`(() => { const a = [...document.querySelectorAll('.statusbar-item a')].find((x) => x.textContent.includes('ICD Workbench')); if (!a) return false; ${press ? 'a.click();' : ''} return true; })()`);
  await until('status bar item', () => button(false));
  done('extension starts and shows its status bar button');
  // By keyboard only, as from any editor.
  const KEYS = { F1: 112, Enter: 13, Escape: 27 };
  const key = async (name) => { for (const type of ['keyDown', 'keyUp']) await win.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: KEYS[name], ...(name === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); };
  const rows = () => win.run(`(() => { const q = document.querySelector('.quick-input-widget'); return q && q.style.display !== 'none' ? { title: q.querySelector('.quick-input-title')?.textContent ?? '', rows: [...q.querySelectorAll('.quick-input-list .monaco-list-row')].map((r) => r.getAttribute('aria-label') ?? r.textContent) } : undefined; })()`);
  const lists = (what, test, ms) => until(what, async () => { const q = await rows(); return q && test(q) && q; }, ms);
  const write = (text) => win.send('Input.insertText', { text });
  const command = async (title) => {
    await key('F1');
    await lists('the Command Palette', (q) => q.rows.length > 0);
    await write(title);
    await lists(`the command ${title}`, (q) => q.rows[0]?.includes(`ICD Workbench: ${title}`));
    await key('Enter');
  };
  // As the palette closes, the editor hands the focus back to the page. When that comes late, it closes the list that the
  // command has just opened. A person asks again, and so does this, but it says so.
  const ask = async (title, test, tries = 3) => {
    await command(title);
    try {
      await lists(title, (q) => q.title.startsWith(title) && test(q), tries > 1 ? 10000 : undefined);
    } catch (e) {
      if (tries === 1 || await rows()) throw e;
      console.log(`     asked again for ${title}, as its list had closed`);
      await ask(title, test, tries - 1);
    }
  };
  const picture = async (name) => { await wait(300); const { result } = await win.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(result.data, 'base64')); };
  await button(true);
  const view = await connect(await until('webview', async () => (await targets()).find((t) => t.type === 'iframe' && t.url.startsWith('vscode-webview:'))));
  const GROUPS = {
    Define: ['Signals', 'Messages', 'Routing'], Hardware: ['LRUs', 'Buses', 'Discretes', 'Analog I/O', 'Connectors', 'Topology'],
    Analyse: ['Health', 'Checks', 'Timing'], Software: ['Signal bindings', 'Requirements', 'Code'], Release: ['Changes', 'Baselines'],
  };
  const D = `const d = document.getElementById('active-frame').contentDocument, w = d.defaultView;
    const by = (css, t) => [...d.querySelectorAll(css)].find((x) => (x.getAttribute('aria-label') ?? x.textContent).trim() === t);
    const click = (css, t) => { const e = by(css, t); if (!e) return false; e.click(); return true; };
    // Through the bar, where only the open group shows its screens.
    const goTo = (t) => {
      const group = Object.entries(${JSON.stringify(GROUPS)}).find(([, screens]) => screens.includes(t))?.[0];
      if (!group) return click('.header-row > a', t);
      if (!by('nav[aria-label="Groups of screens"] a[aria-current]', group)) click('nav[aria-label="Groups of screens"] a', group);
      return click('nav[aria-label="Screens"] a', t);
    };
    const type = (label, v) => { const l = [...d.querySelectorAll('label')].find((l) => l.textContent.startsWith(label)); const i = l && (l.querySelector('input') ?? d.getElementById(l.htmlFor)); if (!i) return false; Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new w.Event('input', { bubbles: true })); return true; };`;
  // Edits that are not saved, over a reload and over quitting. The editor waits for neither.
  const keptIn = path.join(out, 'u/User/workspaceStorage');
  const kept = () => fs.readdirSync(keptIn).flatMap((d) => { const at = path.join(keptIn, d, `${manifest.publisher}.${manifest.name}`, 'unsaved'); return fs.existsSync(at) ? fs.readdirSync(at).filter((n) => /^[^.]+\.json$/.test(n)).map((n) => path.join(at, n)) : []; });
  const data = () => { const at = path.join(ws, 'icd'); return fs.readdirSync(at, { recursive: true }).map(String).filter((n) => fs.statSync(path.join(at, n)).isFile()).sort().map((n) => n + fs.readFileSync(path.join(at, n), 'utf8')).join(); };
  /** The window as it is now, with what is needed to press its buttons and to run its commands. */
  const windowNow = async (isNew = async () => true) => {
    const w = await until('the window', async () => { const t = (await targets()).find((x) => x.type === 'page' && x.url.includes('workbench')); if (!t) return; const c = await connect(t); return (await isNew(c)) && c; });
    await w.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const press = async (name) => { for (const type of ['keyDown', 'keyUp']) await w.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: KEYS[name], ...(name === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); };
    const first = () => w.run(`[...document.querySelectorAll('.quick-input-widget .quick-input-list .monaco-list-row')][0]?.getAttribute('aria-label') ?? ''`);
    return {
      w, press,
      reopen: () => until('the status bar item', () => w.run(`(() => { const a = [...document.querySelectorAll('.statusbar-item a')].find((x) => x.textContent.includes('ICD Workbench')); if (!a) return false; a.click(); return true; })()`)),
      dialog: (says) => until(`the question: ${says}`, () => w.run(`(() => { const t = document.querySelector('.monaco-dialog-box')?.textContent ?? ''; return t.includes(${JSON.stringify(says)}) && t; })()`)),
      closeTab: () => until('the button that closes the tab', () => w.run(`(() => { const t = [...document.querySelectorAll('.tabs-container .tab')].find((x) => x.textContent.includes('ICD Workbench')); const b = t?.querySelector('.tab-actions .action-label'); if (!b) return false; b.click(); return true; })()`)),
      noDialog: () => until('no question', () => w.run(`!document.querySelector('.monaco-dialog-box')`)),
      choose: (name) => until(`the button ${name}`, () => w.run(`(() => { const b = [...document.querySelectorAll('.monaco-dialog-box .monaco-button')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}); if (!b) return false; b.click(); return true; })()`)),
      // It may end the window, so nothing is waited for after the last key.
      command: async (title) => { await press('F1'); await wait(500); await w.send('Input.insertText', { text: title }); await until(`the command ${title}`, async () => (await first()).includes(title)); press('Enter').catch(() => {}); },
      shot: async (name) => { await wait(300); const { result } = await w.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(result.data, 'base64')); },
      page: async () => {
        const v = await until('the page', async () => { for (const t of (await targets()).filter((x) => x.type === 'iframe' && x.url.startsWith('vscode-webview:'))) { const c = await connect(t); if (await c.run(`!!document.getElementById('active-frame')?.contentDocument?.querySelector('header')`).catch(() => false)) return c; } });
        const on = (body) => v.run(`(() => { ${D} ${body} })()`);
        return { on, has: (t) => until('text: ' + t, () => on(`return d.body.textContent.includes(${JSON.stringify(t)})`)), click: (css, t) => until(`click ${t}`, () => on(`return click(${JSON.stringify(css)}, ${JSON.stringify(t)})`)), goTo: (t) => until(`open ${t}`, () => on(`return goTo(${JSON.stringify(t)})`)) };
      },
    };
  };
  const stored = data();
  let now = await windowNow();
  let page = await now.page();
  await page.goTo('LRUs');
  await page.click('button', 'Quick add: basics only');
  await until('the LRU form', () => page.on(`return type('Name', 'SMOKE-KEPT')`));
  await page.click('button', 'Create LRU');
  await page.has('Unsaved changes · 1 edit');
  await until('the edits on disk', () => kept().length === 1);

  const { execSync } = await import('node:child_process');
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
  const name = (pid) => { try { return execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`).toString().trim(); } catch (e) { return e.message; } };
  for (let i = 0; i < 25; i++) {
    if (i % 2) await wait(2000);
    const [set] = kept();
    const pid = JSON.parse(fs.readFileSync(set, 'utf8')).pid;
    const ended = new Promise((r) => code.once('exit', r));
    const t0 = Date.now();
    code.kill('SIGKILL');
    let gone;
    const watch = setInterval(() => { if (gone === undefined && !alive(pid)) gone = Date.now() - t0; }, 50);
    await ended;
    PORT = await freePort();
    code = start(ws);
    now = await windowNow((c) => c.run(`!!document.querySelector('.statusbar-item')`));
    const t1 = Date.now();
    await now.reopen();
    const t2 = Date.now();
    let asked;
    while (Date.now() < t2 + 20000) { if (await now.w.run(`(document.querySelector('.monaco-dialog-box')?.textContent ?? '').includes('were not saved')`).catch(() => false)) { asked = Date.now() - t2; break; } await wait(100); }
    clearInterval(watch);
    console.log(`KILL ${i} pid ${pid}: gone after ${gone}, window ${t1 - t0}, status bar ${t2 - t0}, asked ${asked} ms later${asked === undefined || asked > 3000 || gone > 1000 || gone === undefined ? `, that pid alive ${alive(pid)}, ${name(pid)}, set touched ${fs.existsSync(set) ? Math.round((Date.now() - fs.statSync(set).mtimeMs) / 1000) : 'moved'} s ago` : ''}`);
    if (asked === undefined) { await now.closeTab(); await wait(1000); await now.reopen(); await now.dialog('were not saved'); }
    await now.choose('Restore');
    page = await now.page();
    await page.goTo('LRUs');
    await page.has('SMOKE-KEPT');
  }
} catch (e) {
  console.log('FAIL ' + e.message);
  for (const [name, read] of focusLogs) {
    try { console.log(`Focus in the ${name}:\n  ` + (await read()).join('\n  ')); } catch { /* It is gone. */ }
  }
  process.exitCode = 1;
  // The window as it was at the failure, which is all there is to go by in CI.
  try {
    const t = (await targets()).find((x) => x.type === 'page' && x.url.includes('workbench'));
    const { result } = await (await connect(t)).send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(out, 'failure.png'), Buffer.from(result.data, 'base64'));
  } catch { /* No window to show. */ }
} finally {
  code.kill();
  await wait(1500);
  console.log('Screenshots: ' + out);
  process.exit();
}
