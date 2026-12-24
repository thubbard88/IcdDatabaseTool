// Drives the packaged extension in a throwaway VS Code profile, on macOS. Your own profile is not touched.
//   npm run sample-data -- <workspace>/icd
//   node scripts/smokeTest.mjs <vsix> <workspace> <folder for the profile and screenshots>
// Start with fresh sample data each time: the test saves a change to it.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [vsix, ws, out] = process.argv.slice(2);
if (!out) { console.error('Give the package, a workspace holding icd/ sample data, and an output folder.'); process.exit(1); }
const APP = '/Applications/Visual Studio Code.app/Contents';
const dirs = ['--user-data-dir', path.join(out, 'u'), '--extensions-dir', path.join(out, 'x')];
fs.mkdirSync(path.join(out, 'u/User'), { recursive: true });
fs.writeFileSync(path.join(out, 'u/User/settings.json'), JSON.stringify({ 'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'workbench.startupEditor': 'none', 'security.workspace.trust.enabled': false }));
execFileSync(APP + '/Resources/app/bin/code', ['--install-extension', vsix, ...dirs], { stdio: 'ignore' });
const exe = fs.readdirSync(APP + '/MacOS')[0];
const PORT = 9343;
const code = spawn(path.join(APP, 'MacOS', exe), [`--remote-debugging-port=${PORT}`, ...dirs, '--skip-welcome', '--skip-release-notes', '--new-window', ws], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 20000) {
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
  const send = (method, params = {}) => new Promise((r) => { open.set(++n, r); s.send(JSON.stringify({ id: n, method, params })); });
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'script failed');
    return result.result.value;
  };
  return { send, run };
}
const done = (x) => console.log('ok   ' + x);
try {
  const win = await connect(await until('window', async () => (await targets()).find((t) => t.type === 'page' && t.url.includes('workbench'))));
  await until('status bar item', () => win.run(`(() => { const a = [...document.querySelectorAll('.statusbar-item a')].find((x) => x.textContent.includes('ICD Workbench')); if (!a) return false; a.click(); return true; })()`));
  done('extension starts and shows its status bar button');
  const view = await connect(await until('webview', async () => (await targets()).find((t) => t.type === 'iframe' && t.url.startsWith('vscode-webview:'))));
  const D = `const d = document.getElementById('active-frame').contentDocument, w = d.defaultView;
    const by = (css, t) => [...d.querySelectorAll(css)].find((x) => (x.getAttribute('aria-label') ?? x.textContent).trim() === t);
    const click = (css, t) => { const e = by(css, t); if (!e) return false; e.click(); return true; };
    const type = (label, v) => { const i = [...d.querySelectorAll('label')].find((l) => l.textContent.startsWith(label))?.querySelector('input'); if (!i) return false; Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new w.Event('input', { bubbles: true })); return true; };`;
  const ui = (body) => view.run(`(() => { ${D} ${body} })()`);
  const has = (t) => until('text: ' + t, () => ui(`return d.body.textContent.includes(${JSON.stringify(t)})`));
  const click = (css, t) => until(`click ${t}`, () => ui(`return click(${JSON.stringify(css)}, ${JSON.stringify(t)})`));
  const shot = async (name) => { await wait(300); const { result } = await win.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(result.data, 'base64')); };
  await has('No unsaved changes');
  if (await ui(`return d.body.textContent.includes('Sample data, not saved')`)) throw new Error('Shows the built-in sample, not the data folder');
  done('opens the data folder');
  for (const s of ['Philosophy', 'Signals', 'Messages', 'Devices', 'Buses', 'Discretes', 'Connectors', 'Topology', 'Routing', 'Timing', 'Software', 'Requirements', 'Code', 'Checks', 'Changes', 'Baselines']) {
    await click('header a, nav a', s);
    await until(s + ' is current', () => ui(`return by('a[aria-current="page"]', ${JSON.stringify(s)}) && !!d.querySelector('h1')`));
  }
  done('all 16 screens open');
  await click('header a, nav a', 'Checks');
  await click('button', 'AirData_Status on CAN-A');
  await shot('1-review');
  await click('a', 'Compare rates: [Calibrated Airspeed] to FCC-A');
  await has('Opened from review');
  done('finding opens the timing of that signal and receiver');
  await until('rate box', () => ui(`return type('Frame rate', '100')`));
  await click('button', 'Preview changes');
  await shot('2-timing');
  await click('button', 'Apply');
  await has('Resolved:');
  await click('nav a', 'Frame layout');
  await has('Payload map');
  await shot('3-frame');
  const file = path.join(ws, 'icd/realizations.json');
  const rate = () => JSON.parse(fs.readFileSync(file, 'utf8')).find((r) => r.id === 'ICD-PHY-0301').frames[0].rateHz;
  if (rate() !== 50) throw new Error('Apply wrote to disk');
  done('Apply changes the working copy only');
  await click('button', 'Save');
  await until('100 Hz on disk', () => rate() === 100);
  await has('No unsaved changes');
  done('Save writes the data folder');
  await click('button', 'Back to review');
  await has('Resolved: the checks no longer find a problem with AirData_Status on CAN-A');
  done('Back to review shows the finding resolved');
  await shot('4-back');
  await view.run('0'); await win.send('Page.reload');
  const w2 = await until('window after reload', async () => { const t = (await targets()).find((x) => x.type === 'page' && x.url.includes('workbench')); return t && connect(t); });
  await until('reopen', () => w2.run(`(() => { const a = [...document.querySelectorAll('.statusbar-item a')].find((x) => x.textContent.includes('ICD Workbench')); if (!a) return false; a.click(); return true; })()`));
  const v2 = await until('webview after reload', async () => { const t = (await targets()).find((x) => x.type === 'iframe' && x.url.startsWith('vscode-webview:')); if (!t) return; const c = await connect(t); return (await c.run(`!!document.getElementById('active-frame')?.contentDocument?.body?.textContent.includes('No unsaved changes')`)) && c; });
  await until('messages', () => v2.run(`(() => { ${D} return click('header a, nav a', 'Messages'); })()`));
  await until('saved rate after reload', () => v2.run(`(() => { ${D} return d.body.textContent.includes('transmitted at 100 Hz'); })()`));
  done('after a window reload the saved rate is shown');
} catch (e) { console.log('FAIL ' + e.message); process.exitCode = 1; } finally { code.kill(); await wait(1500); process.exit(); }
