import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { builtInProtocols, defaultsOf, valueOf } from '../src/core/protocols';
import { contrast as ratio, DARK_GROUND, LIGHT_GROUND, lchOf, shade, shadesOf, tint, tintOf } from '../src/webview/lib/shade';
import { MORE_COLORS } from '../src/webview/lib/busKinds';
import { SIGNAL_COLORS } from '../src/core/autoAssign';

const css = readFileSync('src/webview/theme.css', 'utf8');
const tokens = (from: string) => Object.fromEntries([...css.slice(css.indexOf(from)).split('}')[0].matchAll(/--([\w-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
/** How different two colours look, in OKLab: 0.02 can just be told side by side. */
const apart = (a: string, b: string) => { const [p, q] = [a, b].map((x) => { const [l, c, h] = lchOf(x); return [l, c * Math.cos(h), c * Math.sin(h)]; }); return Math.hypot(...p.map((v, i) => v - q[i])); };

const dark = tokens(':root {');
const light = { ...dark, ...tokens(':root:has(> body.vscode-light)') };
const PALETTES = {
  dark,
  light,
  'high contrast dark': { ...dark, ...tokens('body.vscode-high-contrast:not(') },
  'high contrast light': { ...light, ...tokens('\n:root:has(> body.vscode-high-contrast-light) {') },
  'more contrast, dark': { ...dark, ...tokens('@media (prefers-contrast: more)') },
  'more contrast, light': { ...light, ...tokens('  :root:has(> body.vscode-light) {') },
};
const TEXT = ['text', 'text-2', 'muted', 'nav', 'accent', 'warn', 'ok', 'error', 'violet'];
const GROUNDS = ['ground', 'panel', 'sidebar', 'selected'];

describe.each(Object.entries(PALETTES))('%s', (name, t) => {
  const high = name.includes('contrast');
  it('text reads at 4.5 to 1, and at 7 to 1 in high contrast', () => {
    for (const color of TEXT) for (const on of GROUNDS) expect(ratio(t[color], t[on]), `${color} on ${on}`).toBeGreaterThanOrEqual(high && (color === 'text' || on !== 'selected') ? 7 : 4.5);
    for (const [color, on] of [['strong', 'ground'], ['strong', 'selected'], ['text', 'hover'], ['muted', 'hover'], ['on-accent', 'accent'], ['on-accent', 'accent-hover'], ['on-accent', 'muted'], ['on-accent', 'nav'], ['on-accent', 'error'], ['on-color', 'pin-spare'], ['on-color', 'nav']]) {
      expect(ratio(t[color], t[on]), `${color} on ${on}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('focus rings and scroll bars show at 3 to 1', () => {
    for (const line of ['accent', 'ring', 'muted']) for (const on of GROUNDS) expect(ratio(t[line], t[on]), `${line} on ${on}`).toBeGreaterThanOrEqual(3);
  });

  // The dark page has fainter borders than this: 1.5 to 1 for a field and 2.5 to 1 for a card in a drawing.
  it.skipIf(name === 'dark')('borders of fields show at 3 to 1', () => {
    for (const on of GROUNDS) expect(ratio(t['line-strong'], t[on]), on).toBeGreaterThanOrEqual(3);
    if (high) expect(ratio(t.line, t.ground)).toBeGreaterThanOrEqual(3);
  });
});

it('high contrast by the setting of the system has the colours of the high contrast themes', () => {
  expect(PALETTES['more contrast, light']).toEqual(PALETTES['high contrast light']);
  expect(PALETTES['more contrast, dark']).toEqual(PALETTES['high contrast dark']);
});

it('what the browser draws follows, and the hint inside an empty box is as strong as other text', () => {
  const block = (from: string) => css.slice(css.indexOf(from)).split('}')[0];
  expect(block(':root {')).toMatch(/--as-stored: 100%;[^]*color-scheme: dark;\n {2}scrollbar-color: var\(--muted\) var\(--ground\);/);
  expect(block(':root:has(> body.vscode-light), :root:has(> body.vscode-high-contrast-light)')).toMatch(/--as-stored: 0%;\n {2}color-scheme: light;/);
  expect(css).toMatch(/::placeholder { color: var\(--muted\); opacity: 1; }/);
});

it('no screen has a colour of its own, which could not follow the theme', () => {
  const files = readdirSync('src/webview', { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => /^(components|screens)\/.*\.(css|tsx)$/.test(f));
  const fixed = files.flatMap((f) => [...readFileSync(`src/webview/${f}`, 'utf8').matchAll(/#[0-9a-f]{3}(?:[0-9a-f]{3})?\b|\b(?:rgb|hsl)a?\(/gi)].map((m) => `${f}: ${m[0]}`));
  // The face colour of power, which goes through shade() as that of a bus does.
  expect(fixed).toEqual(['components/connections/Pins.tsx: #f28b8b']);
});

describe('stored colours', () => {
  const protocols = builtInProtocols().flatMap((name) => valueOf(defaultsOf(name)) ?? []);
  const offered = [...new Set([...SIGNAL_COLORS, ...protocols.map((p) => p.color), ...MORE_COLORS])];
  const odd = ['#ffffff', '#000000', '#ffff00', '#0000ff', '#ff0000', '#00ff00', '#808080', '#17181c', '#FFEE88'];

  it('read at 4.5 to 1 on every ground of a page, and under the text on them', () => {
    expect([DARK_GROUND, LIGHT_GROUND]).toEqual([dark.panel, light.selected]);
    for (const color of [...offered, ...odd]) {
      const s = shadesOf(color);
      for (const on of ['ground', 'panel']) expect(ratio(s.dark, dark[on]), `${color} on dark ${on}`).toBeGreaterThanOrEqual(4.5);
      for (const p of [light, PALETTES['high contrast light']]) for (const on of GROUNDS) expect(ratio(s.light, p[on]), `${color} on light ${on}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(s.light, light['on-color']), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('are the stored ones on a dark page', () => {
    for (const color of offered) expect(shadesOf(color).dark).toBe(color);
  });

  it('stay apart from each other on a light page', () => {
    const shades = offered.map((color) => shadesOf(color).light);
    expect(new Set(shades).size).toBe(offered.length);
    for (const [i, a] of shades.entries()) for (const b of shades.slice(0, i)) expect(apart(a, b), `${offered[i]} and ${offered[shades.indexOf(b)]}`).toBeGreaterThan(0.04);
  });

  it('read on the ground stored with them', () => {
    for (const p of protocols) {
      const on = tintOf(p.fill) ?? light.panel;
      expect(ratio(shadesOf(p.color).light, on), p.color).toBeGreaterThanOrEqual(4.5);
      expect(ratio(light.text, on), p.fill).toBeGreaterThanOrEqual(7);
    }
  });

  it('are given to the page in both shades at once, so a change of the theme needs no drawing', () => {
    expect(shade('#6cb0ff')).toBe(`color-mix(in srgb, #6cb0ff var(--as-stored), ${shadesOf('#6cb0ff').light})`);
    expect(shade('#6CB0FF')).toBe(shade('#6cb0ff'));
    expect([shade('var(--nav)'), tint('var(--panel)')]).toEqual(['var(--nav)', 'var(--panel)']);
    // Nothing asks which theme it is, so nothing is drawn anew and no edit is lost.
    const files = ['src/webview', 'src/core'].flatMap((d) => readdirSync(d, { recursive: true, encoding: 'utf8' }).map((f) => `${d}/${f.replaceAll('\\', '/')}`)).filter((f) => /\.tsx?$/.test(f));
    expect(files.filter((f) => /vscode-(light|dark|high)/.test(readFileSync(f, 'utf8')))).toEqual([]);
    // Nor do files that are written know of the shades.
    expect(files.filter((f) => /^src\/(webview\/(lib|model)|core)\//.test(f) && /from '.*\/shade'/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});

it('keeps what takes the focus clear of the bars at the top, whose height is measured', () => {
  expect(css).toContain('html { scroll-padding-top: calc(var(--bars, 80px) + 8px); }');
  // And of the bar at the bottom of a workflow.
  expect(readFileSync('src/webview/components/guided/guided.css', 'utf8')).toMatch(/html:has\(\.as-bar\) { scroll-padding-bottom: \d+px; }/);
  expect(readFileSync('src/webview/components/inspector/PlaceBar.tsx', 'utf8')).toContain("setProperty('--bars'");
});

it('links are underlined, also in a paragraph, where the editor would take that away', () => {
  expect(css).toMatch(/\na { color: var\(--accent\); text-decoration: underline; }/);
});
