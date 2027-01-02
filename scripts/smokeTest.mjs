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
import { build } from 'esbuild';
const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// The names of the screens and their groups are read from the program, so that the two cannot drift apart.
const bundled = await build({ stdin: { contents: "export { ABOUT, GROUPS } from './src/webview/lib/screens'; export { screenLabel } from './src/core/places';", resolveDir: root }, bundle: true, format: 'esm', write: false, logLevel: 'error' });
const { ABOUT, GROUPS, screenLabel } = await import(`data:text/javascript,${encodeURIComponent(bundled.outputFiles[0].text)}`);
const [editor = 'stable', vsix = path.join(root, `${manifest.name}-${manifest.version}.vsix`), given] = process.argv.slice(2);
if (!fs.existsSync(vsix)) { console.error(`${vsix} is not there. Run "npm run package" first.`); process.exit(1); }
// Short on purpose: the profile holds a socket, and macOS allows about 100 characters for its path.
const out = given ? path.resolve(given) : fs.mkdtempSync(path.join(os.tmpdir(), 'icd-smoke-'));
const ws = path.join(out, 'workspace');
if (fs.existsSync(ws)) { console.error(`${ws} is left from an earlier run. The test changes its data, so name a new folder.`); process.exit(1); }
// npm and the editor's command line are .cmd files on Windows. Those start only through the shell, which takes one line of text.
/** Puts a program with one code block, its source and the two folders into a data folder, from outside the editor. */
function addBlocks(folder) {
  const [root, scale] = ['ICD-BLK-700001', 'ICD-BLK-700002'];
  const type = { base: 'int32' };
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); fs.writeFileSync(path.join(folder, name), text); };
  write('hand/scale.cpp', '// By hand.\n#include "icd_blocks/smoke/scale.hpp"\nvoid icd_blocks::smoke::scale::Block::step(const In&, const Out&) {}\n');
  for (const block of [
    { id: root, name: 'smoke', kind: 'parent', rateHz: 100, ports: [{ id: `${root}-P100001`, name: 'value', place: 1, direction: 'in', type }, { id: `${root}-P100002`, name: 'result', place: 2, direction: 'out', type, from: `${scale}-P100002` }] },
    { id: scale, name: 'scale', kind: 'code', parent: root, source: { form: 'function', path: 'scale.cpp' }, ports: [{ id: `${scale}-P100001`, name: 'value', place: 1, direction: 'in', type, from: `${root}-P100001` }, { id: `${scale}-P100002`, name: 'scaled', place: 2, direction: 'out', type }] },
  ]) write(`blocks/${block.id}.json`, JSON.stringify({ block }, null, 2));
  const project = JSON.parse(fs.readFileSync(path.join(folder, 'project.json'), 'utf8'));
  write('project.json', `${JSON.stringify({ ...project, blockSettings: { sourceRoot: 'hand', generatedFolder: 'generated' } }, null, 2)}\n`);
}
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
fs.writeFileSync(path.join(out, 'u/User/settings.json'), JSON.stringify({ 'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'workbench.startupEditor': 'none', 'window.dialogStyle': 'custom', 'window.restoreWindows': 'all', 'security.workspace.trust.enabled': false, 'files.simpleDialog.enable': true, 'icdWorkbench.userName': 'Smoke Test' }));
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
  // Right after the command before it, the palette can close as a list can (see `ask`), before anything was chosen in it.
  const command = async (title, tries = 3) => {
    try {
      await key('F1');
      await lists('the Command Palette', (q) => q.rows.length > 0, tries > 1 ? 10000 : undefined);
      await write(title);
      await lists(`the command ${title}`, (q) => q.rows[0]?.includes(`ICD Workbench: ${title}`), tries > 1 ? 10000 : undefined);
    } catch (e) {
      if (tries === 1 || await rows()) throw e;
      console.log(`     opened the Command Palette again for ${title}, as it had closed`);
      return command(title, tries - 1);
    }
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
  await ask('Find Object', (q) => q.rows.length > 1);
  await write('mach');
  await lists('[Mach] first', (q) => q.rows[0]?.includes('ICD-SIG-0613'));
  await picture('0-find-object');
  await key('Enter');
  const view = await connect(await until('webview', async () => (await targets()).find((t) => t.type === 'iframe' && t.url.startsWith('vscode-webview:'))));
  const D = `const d = document.getElementById('active-frame').contentDocument, w = d.defaultView;
    const by = (css, t) => [...d.querySelectorAll(css)].find((x) => (x.getAttribute('aria-label') ?? x.textContent).trim() === t);
    const click = (css, t) => { const e = by(css, t); if (!e) return false; e.click(); return true; };
    // Through the bar, where only the open group shows its screens. By the address of a screen, as its name may change.
    const goTo = (id) => {
      const t = ${JSON.stringify(Object.fromEntries([ABOUT, ...GROUPS.flatMap((g) => g.screens)].map((x) => [x.id, x.label])))}[id];
      const group = ${JSON.stringify(Object.fromEntries(GROUPS.flatMap((g) => g.screens.map((x) => [x.id, g.label]))))}[id];
      if (!group) return click('.header-row > a', t);
      if (!by('nav[aria-label="Groups of screens"] a[aria-current]', group)) click('nav[aria-label="Groups of screens"] a', group);
      return click('nav[aria-label="Screens"] a', t);
    };
    const type = (label, v) => { const l = [...d.querySelectorAll('label')].find((l) => l.textContent.startsWith(label)); const i = l && (l.querySelector('input') ?? d.getElementById(l.htmlFor)); if (!i) return false; Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new w.Event('input', { bubbles: true })); return true; };`;
  const ui = (body) => view.run(`(() => { ${D} ${body} })()`);
  const has = (t) => until('text: ' + t, () => ui(`return d.body.textContent.includes(${JSON.stringify(t)})`));
  const click = (css, t) => until(`click ${t}`, () => ui(`return click(${JSON.stringify(css)}, ${JSON.stringify(t)})`));
  const goTo = (t) => until(`open ${t}`, () => ui(`return goTo(${JSON.stringify(t)})`));
  const shot = async (name) => { await wait(300); const { result } = await win.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(result.data, 'base64')); };
  await has('ICD-SIG-0613');
  await ui(`(${watchFocus})(w)`);
  focusLogs.push(['page', () => ui('return w.__focusLog')]);
  await until('the signal in the side bar', () => win.run(`!!document.querySelector('.pane-body .monaco-list-row.selected[aria-label*="Mach"]')`));
  await picture('0-found');
  done('Find Object opens a signal in a closed workbench, and selects it in the side bar');
  const focused = (part) => until(`the focus on ${part}`, () => ui(`return d.hasFocus() && (d.activeElement === d.body ? '' : d.activeElement?.getAttribute('aria-label') ?? d.activeElement?.textContent ?? '').includes(${JSON.stringify(part)})`));
  // Typed, chosen, shown, and the part of the screen that then has the focus.
  for (const [title, choice, text, at] of [
    ['Find Object', 'ICD-PHY-0301-F1', 'Payload map'], ['Find Object', 'HLR-0611-020', 'Generated requirements', 'HLR-0611-020'], ['Find Object', 'FCC-A CAN1', 'FCC-A · ports', 'CAN1'],
    ['Show Messages Sent by LRU', 'ADC-1', 'Messages it sends', 'AirData_Rates'], ['Open Ports of LRU', 'FCC-A', 'FCC-A · ports', 'Define a type from these ports'],
    ['Compare with Baseline', '2.2', 'Compare · 2.2 to working copy', 'Compare · 2.2'], ['Generate Latency Report', undefined, 'Whole project'], ['Change Signal Rate', 'ICD-SIG-0611', 'Propose a rate'], ['Resolve Late or Unassessed Delivery', '[Calibrated Airspeed] to FCC-A', 'Find out why'],
    ['Replace LRU', 'FCC-A', 'What FCC-A has now'], ['Prepare Release', undefined, 'Choose what to release'], ['Add Signal', undefined, 'Define the signal'], ['Add Message', undefined, 'Name the message and choose its signals'], ['Add LRU', undefined, 'Name the LRU and its hardware'], ['Add Bus', undefined, 'Choose the protocol and its settings'], ['Import DBC', undefined, 'Choose the DBC file and the bus'], ['Import Spreadsheet', undefined, 'Choose a workbook or CSV files'],
  ]) {
    if (!choice) await command(title);
    else {
      // The list can also close just after it was shown (see `ask`), so the whole choice is made again then.
      for (let tries = 3; ; tries--) {
        await ask(title, (q) => q.rows.length > 1);
        await write(choice);
        try { await lists(choice, (q) => q.rows[0]?.includes(choice.split(' ').pop()), tries > 1 ? 10000 : undefined); break; }
        catch (e) {
          if (tries === 1 || await rows()) throw e;
          console.log(`     asked again for ${title}, as its list closed before the choice`);
        }
      }
      await key('Enter');
    }
    await has(text);
    if (at) await focused(at);
    await picture(`0-${title} ${choice ?? ''}`.trim().toLowerCase().replaceAll(' ', '-'));
  }
  await click('button', 'Discard draft');
  for (const [title, says] of [['Show Unassigned Signals', 'Every signal in use is in a message.'], ['Show Overloaded Buses', 'load limit']]) {
    await command(title);
    await until(says, () => win.run(`[...document.querySelectorAll('.notification-toast')].some((x) => x.textContent.includes(${JSON.stringify(says)}))`));
  }
  await picture('0-said');
  done('the task commands open the view they name, with the focus on it');
  await goTo('checks');
  await ask('Find Object', () => true);
  await write('nothing like this');
  await lists('no result', (q) => q.rows.length === 1 && q.rows[0].includes('Nothing matches'));
  await picture('0-nothing');
  await key('Escape');
  await until('Checks still open', async () => !(await rows()) && ui(`return !!by('a[aria-current="page"]', ${JSON.stringify(screenLabel('checks'))})`));
  done('Find Object says when nothing matches, and changes nothing when dismissed');
  await has('No unsaved changes');
  if (await ui(`return d.body.textContent.includes('No folder selected')`)) throw new Error('Did not open the data folder');
  done('opens the data folder');
  // Fails when a font is missing from the package or the content security policy stops the style sheet or a font.
  for (const font of ['14px Inter', '600 14px Inter', "12px 'JetBrains Mono'", '16px KaTeX_Main', 'italic 16px KaTeX_Math']) {
    if (!(await view.run(`document.getElementById('active-frame').contentDocument.fonts.load(${JSON.stringify(font)}).then((f) => f.length > 0)`))) throw new Error('Font not loaded: ' + font);
  }
  done('style sheet and fonts load');
  const screens = [ABOUT, ...GROUPS.flatMap((g) => g.screens)].map((x) => x.id);
  for (const s of screens) {
    await goTo(s);
    await until(screenLabel(s) + ' is current', () => ui(`return by('a[aria-current="page"]', ${JSON.stringify(screenLabel(s))}) && !!d.querySelector('h1')`));
  }
  done(`all ${screens.length} screens open`);
  await goTo('signals');
  await click('button', 'Add signal');
  await until('the workflow', () => ui(`return !!d.querySelector('h1') && d.body.textContent.includes('Logical signal') && d.body.textContent.includes('Frame assignment')`));
  await shot('0-new-signal');
  await click('button', 'Discard draft');
  await goTo('signals');
  await click('button', 'Quick add: basics only');
  await until('the short form', () => ui(`return type('Name', 'Smoke Test Signal')`));
  done('Add signal and Quick add open their forms');
  await click('nav[aria-label="Groups of screens"] a', GROUPS.find((g) => g.id === 'aircraft').label);
  await until('the question about what was typed', () => ui(`return d.activeElement.textContent === 'Keep editing'`));
  await click('button', 'Discard the edits');
  await goTo('devices');
  await has('Installed LRUs');
  done('Leaving a form with something typed in it asks first');
  await click('button', 'Quick add: basics only');
  await until('the LRU form', () => ui(`return type('Name', 'SMOKE-1')`));
  await click('button', 'Create LRU');
  await has('Created SMOKE-1.');
  await shot('0-new-device');
  await ask('Find Object', () => true);
  await write('SMOKE-1');
  await lists('the unsaved device', (q) => q.rows[0]?.includes('SMOKE-1'));
  await key('Escape');
  await until('the list closed', async () => !(await rows()));
  await click('button', 'Undo');
  await has('No unsaved changes');
  done('Quick add creates a device and opens it, Find Object knows it before it is saved, and Undo takes it back');
  await goTo('devices');
  await click('button', 'Quick add: basics only');
  await until('the LRU form', () => ui(`return type('Name', 'SMOKE-2')`));
  await click('button', 'Create LRU');
  await click('button', 'Discard changes');
  await until('Keep editing has the focus', () => ui(`return d.activeElement.textContent === 'Keep editing'`));
  await shot('0-discard');
  await click('button', 'Keep editing');
  await has('Unsaved changes · 1 edit');
  await click('button', 'Discard changes');
  await click('button', 'Discard 1 unsaved edit');
  await has('No unsaved changes');
  done('Discard changes asks first, and then drops the edit');
  await goTo('devices');
  await click('button', 'Add LRU');
  await until('the workflow', () => ui(`return d.body.textContent.includes('Sampling and wiring') && type('Name', 'SMOKE-2')`));
  await shot('0-add-lru');
  await click('button', 'Discard draft');
  await click('button', 'Discard draft');
  await has('Installed LRUs');
  await has('No unsaved changes');
  done('Add LRU opens its workflow, and cancelling leaves the project as it was');
  await goTo('buses');
  await click('button', 'Add bus');
  await until('the workflow', () => ui(`return d.body.textContent.includes('Connectivity') && type('Name', 'SMOKE-BUS')`));
  await click('button', 'Continue');
  await has('Ports for SMOKE-BUS');
  await shot('0-add-bus');
  await click('button', 'Discard draft');
  await click('button', 'Discard draft');
  await has('All connections');
  await has('No unsaved changes');
  done('Add bus opens its workflow, and cancelling leaves the project as it was');
  await goTo('devices');
  await click('main th a', 'FCC-A');
  await click('button', 'Replace FCC-A');
  await has('What FCC-A has now');
  await until('the choice of a new device', () => ui(`const i = [...d.querySelectorAll('input[type=radio]')].find((x) => x.parentElement.textContent.startsWith('No, a new LRU')); if (!i) return false; i.click(); return true;`));
  await until('its name', () => ui(`return type('Name of the new LRU', 'SMOKE-3')`));
  await shot('0-replace-lru');
  await click('button', 'Discard draft');
  await click('button', 'Discard draft');
  await has('FCC-A · ports');
  await has('No unsaved changes');
  done('Replace opens its workflow for a device, and cancelling leaves the project as it was');
  await goTo('devices');
  await until('the search box', () => ui(`return type('Search', 'air data')`));
  await until('fewer devices', () => ui(`return !!by('main th a', 'ADC-1') && !by('main th a', 'DCU')`));
  await shot('0-devices');
  await click('main th a', 'ADC-1');
  await click('button', 'Rename ADC-1');
  await until('the rename form', () => ui(`return type('New name for ADC-1', 'ADC-X')`));
  await shot('0-rename');
  await click('form button', 'Rename');
  await has('Renamed ADC-1 to ADC-X.');
  await goTo('routing');
  await has('ADC-X');
  await click('button', 'Undo');
  await has('ADC-1');
  await has('No unsaved changes');
  done('Rename changes the name of a device on another screen too, and Undo takes it back');
  await goTo('signals');
  await until('the row of the airspeed', () => ui(`const cell = d.querySelector('[data-record="ICD-SIG-0611"] td'); if (cell) cell.click(); return !!cell`));
  await until('its properties', () => ui(`return d.querySelector('.inspector:not([hidden]) h2')?.textContent === '[Calibrated Airspeed]'`));
  await until('its heading below the bars', () => ui(`return d.querySelector('.inspector-head').getBoundingClientRect().top >= d.querySelector('.place-bar').getBoundingClientRect().bottom - 1`));
  await shot('0-properties');
  await click('.inspector a', 'ADC-1');
  await click('button', 'Go back');
  await until('its properties again', () => ui(`return d.querySelector('.inspector:not([hidden]) h2')?.textContent === '[Calibrated Airspeed]'`));
  done('Selecting a signal shows its properties, and Back returns to them from a device');
  for (const [name, css, title] of [
    ['devices', '[data-record] td', 'ADC-1'], ['routing', '[role=grid] button[aria-label^="FCC-A receives AirData_Status"]', 'AirData_Status at FCC-A'],
    ['topology', '[data-testid=topology-canvas] [aria-label="CAN-A"]', 'CAN-A'], ['messages', '[data-record="ICD-SIG-0613"] td', '[Mach]'],
  ]) {
    await goTo(name);
    await until(`something to select on ${screenLabel(name)}`, () => ui(`const x = d.querySelector('main ' + ${JSON.stringify(css)}); if (x) x.click(); return !!x`));
    await until(`the properties of ${title}`, () => ui(`return d.querySelector('.inspector:not([hidden]) h2')?.textContent === ${JSON.stringify(title)}`));
    await shot(`0-properties-${name}`);
  }
  await has('No unsaved changes');
  done('Devices, Routing, Topology and Messages show the properties of what is selected, and change nothing');
  // The order in which an interface is built: describe an LRU, subscribe on an installed one, analyse from end to end.
  await goTo('descriptions');
  // The sample project has no description yet, so the page is its beginning: the list, and the way to add one.
  await until('the page of the descriptions', () => ui(`return d.querySelector('h1')?.textContent === ${JSON.stringify(screenLabel('descriptions'))} && !!by('nav[aria-label="LRU descriptions"] button', 'Add a description')`));
  await shot('0-descriptions');
  await goTo('devices');
  // The list still has the search from above.
  await until('the search box', () => ui(`return type('Search', '')`));
  await click('main th a', 'SPT-L');
  await has('Receives');
  await until('the search for messages', () => ui(`return type('Search messages', 'AirData_Status')`));
  const refused = () => until('a row that cannot be ticked, with its reason', () => ui(`const box = d.querySelector('input[aria-label="Subscribe to AirData_Status on CAN-A"]'); return !!box && box.disabled && !box.checked && box.closest('tr').textContent.includes('SPT-L is not connected to ADC-1')`));
  await refused();
  await until('the row in view', () => ui(`d.querySelector('input[aria-label="Subscribe to AirData_Status on CAN-A"]').scrollIntoView({ block: 'center' }); return true;`));
  await shot('0-receives');
  await click('a', 'Connect ports: AirData_Status on CAN-A');
  await has('CAN-A · settings');
  await has('Opened from SPT-L › Receives');
  await shot('0-reason');
  await click('button', 'Back to SPT-L › Receives');
  await refused();
  await goTo('endtoend');
  await until('a path from end to end', () => ui(`return d.querySelector('h1')?.textContent.startsWith('End to end: ') && ['Result', 'The path', 'Delay'].every((t) => [...d.querySelectorAll('h2')].some((h) => h.textContent === t))`));
  await shot('0-end-to-end');
  await has('No unsaved changes');
  done('LRU descriptions open, a message that cannot be subscribed says why and the way back from the reason returns to it, and End to end shows a path');
  await goTo('checks');
  await click('button', 'AirData_Status on CAN-A');
  await shot('1-review');
  await click('a', 'Compare rates: [Calibrated Airspeed] to FCC-A');
  await has('Opened from Checks');
  done('finding opens the timing of that signal and receiver');
  await until('rate box', () => ui(`return type('Frame rate', '100')`));
  // Sending more often does not shorten the delay by itself: the receiver has to look more often too.
  await until('sample rate box', () => ui(`return type('FCC-A sample rate', '100')`));
  await click('button', 'Preview changes');
  await shot('2-timing');
  await click('button', 'Apply');
  await has('Resolved:');
  await click('.studio-tabs nav a', 'Messages');
  await has('Payload map');
  await shot('3-frame');
  const file = path.join(ws, 'icd/definitions/ICD-DEF-0142/R1.json');
  const rate = () => JSON.parse(fs.readFileSync(file, 'utf8')).revision.encodings.find((e) => e.id === 'ICD-DEF-0142-E0301').frames[0].rateHz;
  if (rate() !== 50) throw new Error('Apply wrote to disk');
  done('Apply changes the working copy only');
  await click('button', 'Save');
  await until('100 Hz on disk', () => rate() === 100);
  await has('No unsaved changes');
  done('Save writes the data folder');
  const mark = JSON.parse(fs.readFileSync(path.join(ws, 'icd/definitions/ICD-DEF-0142/R1.json'), 'utf8')).changed;
  if (mark?.by !== 'Smoke Test') throw new Error('Save did not record who made the change');
  done('Save records the name from the setting');
  await click('button', 'Back to Checks');
  await has('Resolved: the checks no longer find a problem with AirData_Status on CAN-A');
  done('Back to Checks shows the finding resolved');
  await shot('4-back');
  await win.run('window.beforeReload = true'); await win.send('Page.reload');
  const w2 = await until('window after reload', async () => { const t = (await targets()).find((x) => x.type === 'page' && x.url.includes('workbench')); return t && connect(t); });
  await until('reopen', () => w2.run(`(() => { if (window.beforeReload) return false; const a = [...document.querySelectorAll('.statusbar-item a')].find((x) => x.textContent.includes('ICD Workbench')); if (!a) return false; a.click(); return true; })()`));
  const v2 = await until('webview after reload', async () => { const t = (await targets()).find((x) => x.type === 'iframe' && x.url.startsWith('vscode-webview:')); if (!t) return; const c = await connect(t); return (await c.run(`!!document.getElementById('active-frame')?.contentDocument?.body?.textContent.includes('No unsaved changes')`)) && c; });
  await until('messages', () => v2.run(`(() => { ${D} return goTo('messages'); })()`));
  await until('saved rate after reload', () => v2.run(`(() => { ${D} return d.body.textContent.includes('transmitted at 100 Hz'); })()`));
  done('after a window reload the saved rate is shown');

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
  await page.goTo('devices');
  await page.click('button', 'Quick add: basics only');
  await until('the LRU form', () => page.on(`return type('Name', 'SMOKE-KEPT')`));
  await page.click('button', 'Create LRU');
  await page.has('Unsaved changes · 1 edit');
  await until('the edits on disk', () => kept().length === 1);
  await now.w.run('window.beforeReload = true');
  await now.command('Developer: Reload Window');
  now = await windowNow(async (c) => !(await c.run('!!window.beforeReload')) && c.run(`!!document.querySelector('.statusbar-item')`));
  await now.reopen();
  const words = await now.dialog('were not saved');
  if (!words.includes('LRU SMOKE-KEPT: added')) throw new Error('The question does not say what the edits are: ' + words);
  await now.shot('5-restore');
  await now.choose('Restore');
  page = await now.page();
  await page.has('Unsaved changes');
  // The page of the device was open, and only the edits hold it.
  await until('the page that was left', () => page.on(`return d.querySelector('h1')?.textContent.includes('SMOKE-KEPT')`));
  await page.has('not committed');
  await now.shot('5-reopened');
  if (data() !== stored) throw new Error('Edits that were put back were written to the data folder');
  done('after Reload Window the unsaved edits are offered, and put back on the page that was left');

  // The editor's own command to quit, which its list of commands does not have on macOS. Then an end without any warning.
  const quit = async () => { for (const type of ['keyDown', 'keyUp']) now.w.send('Input.dispatchKeyEvent', { type, key: 'F9', code: 'F9', windowsVirtualKeyCode: 120, modifiers: 2 | 8 }).catch(() => {}); };
  for (const [how, end] of [['quitting', quit], ['the editor was killed', async () => code.kill('SIGKILL')]]) {
    const ended = new Promise((r) => code.once('exit', r));
    await end();
    let late;
    await Promise.race([ended, new Promise((_, j) => { late = setTimeout(() => j(new Error('The editor did not end: ' + how)), 30000); })]);
    clearTimeout(late);
    if (kept().length !== 1) throw new Error('The edits are not on disk after ' + how);
    PORT = await freePort();
    code = start(ws);
    now = await windowNow((c) => c.run(`!!document.querySelector('.statusbar-item')`));
    await now.reopen();
    await now.dialog('were not saved');
    await now.choose('Restore');
    page = await now.page();
    await page.goTo('devices');
    await page.has('SMOKE-KEPT');
    done(`after ${how} and a new start too`);
  }

  await now.closeTab();
  await now.dialog('closed with unsaved changes');
  await now.shot('6-closed');
  await now.press('Escape');
  await now.noDialog();
  page = await now.page();
  await page.goTo('devices');
  await page.has('SMOKE-KEPT');
  await page.has('Unsaved changes');
  done('Escape goes back to the edits after the tab was closed');
  await now.closeTab();
  await now.dialog('closed with unsaved changes');
  await now.choose('Discard');
  await until('nothing kept on disk', () => kept().length === 0);
  await now.reopen();
  page = await now.page();
  await page.has('No unsaved changes');
  await until('the catalogue, as the device is gone', () => page.on(`return d.querySelector('h1')?.textContent.includes('Installed LRUs')`));
  if (data() !== stored) throw new Error('The data folder was changed without a save');
  done('Discard gives them up, and nothing is offered after it');

  // The extensions are restarted under an open tab. Nothing answers it any more: it says so, and hands over what is not saved.
  const addDevice = async (name) => {
    await page.goTo('devices');
    await page.click('button', 'Quick add: basics only');
    await until('the LRU form', () => page.on(`return type('Name', '${name}')`));
  };
  await addDevice('SMOKE-CUT');
  await page.click('button', 'Create LRU');
  await page.has('Unsaved changes · 1 edit');
  await addDevice('SMOKE-LATE');
  const marks = path.join(out, 'u/User/globalStorage', `${manifest.publisher}.${manifest.name}`, 'alive');
  const [before] = fs.readdirSync(marks).filter((n) => n !== 'control');
  await now.command('Developer: Restart Extension Host');
  await until('the end of the run that made the page', () => !fs.existsSync(path.join(marks, before)));
  // At once, before the page can know: this edit is in the page alone.
  await page.click('button', 'Create LRU');
  await page.has('This tab is cut off');
  await page.has('Your 2 unsaved edits can be taken along');
  await page.click('button', 'Undo');
  await page.has('Unsaved changes · 2 edits');
  await now.shot('7-cut-off');
  // A real click: the editor follows no other on a link to a command.
  const at = async (run, find) => run(`(() => { ${find} })()`);
  const view7 = await until('the cut off page', async () => { for (const t of (await targets()).filter((x) => x.type === 'iframe' && x.url.startsWith('vscode-webview:'))) { const c = await connect(t); if (await c.run(`!!document.getElementById('active-frame')?.contentDocument?.querySelector('.cut-off a')`).catch(() => false)) return c; } });
  const link = await at(view7.run, `const f = document.getElementById('active-frame'), r = f.contentDocument.querySelector('.cut-off a').getBoundingClientRect(), o = f.getBoundingClientRect(); return { x: o.x + r.x + r.width / 2, y: o.y + r.y + r.height / 2 };`);
  const frame = await at(now.w.run, `const r = [...document.querySelectorAll('iframe.webview')].find((f) => f.getBoundingClientRect().width > 0).getBoundingClientRect(); return { x: r.x, y: r.y };`);
  for (const type of ['mousePressed', 'mouseReleased']) await now.w.send('Input.dispatchMouseEvent', { type, x: frame.x + link.x, y: frame.y + link.y, button: 'left', clickCount: 1 });
  // The old tab goes, and with it its page. Until then the new page is not the only one there is.
  await until('the old page gone, and a new one', async () => { const pages = (await targets()).filter((x) => x.type === 'iframe' && x.url.startsWith('vscode-webview:')); return pages.length === 1 && (await (await connect(pages[0])).run(`(() => { const d = document.getElementById('active-frame')?.contentDocument; return !!d?.querySelector('header') && !d.querySelector('.cut-off'); })()`)); });
  if (await now.w.run(`[...document.querySelectorAll('.tabs-container .tab')].filter((t) => t.textContent.includes('ICD Workbench')).length`) !== 1) throw new Error('The tab that was cut off stays beside the new one');
  page = await now.page();
  await page.has('Unsaved changes');
  await page.goTo('devices');
  await page.has('SMOKE-CUT');
  await page.has('SMOKE-LATE');
  if (data() !== stored) throw new Error('The data folder was changed without a save');
  await page.click('button', 'Save');
  await page.has('No unsaved changes');
  if (!data().includes('SMOKE-CUT') || !data().includes('SMOKE-LATE')) throw new Error('Not all of what was handed over was saved');
  done('after Restart Extension Host the open tab says that it is cut off, and hands every unsaved edit to a new one');

  // A commit is stored at once, also when the tab is closed right after it.
  await page.goTo('changes');
  await until('the commit form', () => page.on(`const t = [...d.querySelectorAll('label')].find((l) => l.textContent.startsWith('Change message'))?.querySelector('textarea'); if (!t) return false; Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(t, 'SMOKE-COMMIT'); t.dispatchEvent(new w.Event('input', { bubbles: true })); return true;`));
  await until('the commit button', () => page.on(`const b = [...d.querySelectorAll('button')].find((x) => /^Commit \\d+ change/.test(x.textContent)); if (!b || b.disabled) return false; b.click(); return true;`));
  await now.closeTab();
  await until('the commit in the files', () => data().includes('SMOKE-COMMIT'));
  await now.noDialog();
  await now.reopen();
  page = await now.page();
  await page.has('No unsaved changes');
  await page.has('SMOKE-COMMIT');
  await now.shot('7-committed');
  done('a commit is stored at once, with the tab closed right after it, and nothing is asked');

  // The folder is asked for in the editor's own list, and not in a dialog of the system, by the setting above.
  const place = path.join(out, 'practice');
  fs.mkdirSync(place);
  await now.command('ICD Workbench: Open the Sample Aircraft');
  await until('the folders to choose from', () => now.w.run(`(() => { const q = document.querySelector('.quick-input-widget'); if (!q?.textContent.includes('Folder for the sample aircraft') || !q.querySelector('.monaco-list-row')) return false; const i = q.querySelector('.quick-input-box input'); i.focus(); i.select(); return true; })()`));
  // The list puts its own path in the box as it comes, so what is there is chosen after that.
  await wait(500);
  await now.w.run(`document.querySelector('.quick-input-box input').select()`);
  await now.w.send('Input.insertText', { text: place + path.sep });
  await wait(1000);
  // Older editors call it OK.
  await until('the button that takes the folder', () => now.w.run(`(() => { const b = [...document.querySelectorAll('.quick-input-widget .monaco-button')].find((x) => ['OK', 'Put the Sample Here'].includes(x.textContent.trim())); b?.click(); return !!b; })()`));
  await until('the message that says which folder', () => now.w.run(`[...document.querySelectorAll('.notification-toast')].some((x) => x.textContent.includes('puffin-p212'))`));
  page = await now.page();
  await page.goTo('devices');
  await page.has('Installed LRUs');
  await until('the sample in the workbench', () => page.on(`return !d.body.textContent.includes('SMOKE-') && d.body.textContent.includes('puffin-p212')`));
  await now.shot('8-sample');
  done('Open the Sample Aircraft puts a copy in a folder and opens it');
  // The pages are written apart from the program, and are asked for once they are there.
  const first = path.join(root, 'docs/help/start.md');
  if (fs.existsSync(first)) {
    const heading = fs.readFileSync(first, 'utf8').match(/^# (.+)$/m)[1];
    await now.command('ICD Workbench: Help');
    await until('the first page of the help, with its pictures', async () => {
      for (const t of (await targets()).filter((x) => x.type === 'iframe' && x.url.includes('markdown-language-features'))) {
        if (await (await connect(t)).run(`(() => { const d = document.getElementById('active-frame')?.contentDocument; return !!d && d.querySelector('h1')?.textContent.trim() === ${JSON.stringify(heading)} && [...d.images].every((i) => i.complete && i.naturalWidth > 0); })()`)) return true;
      }
    });
    await until('the help beside the workbench', () => now.w.run(`[...document.querySelectorAll('.tabs-container')].filter((t) => t.textContent.includes('ICD Workbench') || t.textContent.includes('Preview')).length === 2`));
    await now.shot('8-help');
    // Asked for again, it is the same preview in the same column, whatever has the focus, and never a tab over the workbench.
    const columns = () => now.w.run(`[...document.querySelectorAll('.tabs-container')].map((c) => [...c.querySelectorAll('.tab')].map((x) => (x.textContent.includes('ICD Workbench') ? 'workbench' : x.textContent.includes('start.md') ? 'help' : x.textContent.trim())).join('+')).join(' | ')`);
    for (const on of ['', 'ICD Workbench', 'start.md', '']) {
      if (on) {
        const { x, y } = await now.w.run(`(() => { const r = [...document.querySelectorAll('.tabs-container .tab')].find((t) => t.textContent.includes('${on}')).getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await now.w.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      }
      await now.command('ICD Workbench: Help');
      // A second one would come a moment later.
      await wait(2000);
      const seen = await columns();
      if (seen !== 'workbench | help') throw new Error(`Help asked for again${on && ` from ${on}`} gives the columns ${seen}`);
    }
    await now.shot('8-help-again');
    done('Help opens the first page from the package, with its pictures, and only once');
  }

  // The files of a block. The blocks come from outside, as with a Git checkout: nothing is written before the folder was shown.
  const sample = fs.readdirSync(place, { recursive: true }).map(String).filter((n) => path.basename(n) === 'project.json' && !n.includes('committed')).map((n) => path.dirname(path.join(place, n)))[0];
  const generated = path.join(sample, 'generated');
  addBlocks(sample);
  page = await now.page();
  await page.goTo('code');
  await page.click('button', 'Write generated files');
  await page.has('has not written into this folder before');
  if (fs.existsSync(generated)) throw new Error('Generated files were written before the folder was shown');
  await page.click('button', 'Write into this folder');
  await page.has('All generated files are as they would be written');
  const header = path.join(generated, 'icd_blocks/smoke/scale.hpp');
  // The window keeps the focus, so only a watch of the folder can tell.
  fs.appendFileSync(header, '// by hand\n');
  await page.has('different: icd_blocks/smoke/scale.hpp, changed by hand');
  await now.shot('9-generated');
  done('Code writes the generated files once the folder was shown, and sees a change from outside');
  await until('the block', () => page.on(`const s = [...d.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.textContent === 'smoke/scale')); if (!s) return false; Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value').set.call(s, [...s.options].find((o) => o.textContent === 'smoke/scale').value); s.dispatchEvent(new w.Event('change', { bubbles: true })); return true;`));
  await page.click('a', 'Show on Blocks');
  await page.click('button', 'Open source');
  await until('the source, at the function', () => now.w.run(`[...document.querySelectorAll('.tabs-container .tab')].some((t) => t.textContent.includes('scale.cpp')) && /Ln 3\\b/.test(document.querySelector('.statusbar')?.textContent ?? '')`));
  await now.shot('9-source');
  done('Open source opens the file of a block at its function');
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
