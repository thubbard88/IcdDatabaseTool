import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync('src/webview/theme.css', 'utf8');
const tokens = (from: string) => Object.fromEntries([...css.slice(css.indexOf(from)).split('}')[0].matchAll(/--([\w-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

it('every text colour reads at 4.5 to 1, the hint inside an empty box included', () => {
  const t = tokens(':root');
  for (const name of ['text', 'text-2', 'muted', 'nav', 'accent', 'warn', 'ok', 'error', 'violet']) for (const on of ['ground', 'panel', 'sidebar', 'selected']) expect(ratio(t[name], t[on]), `${name} on ${on}`).toBeGreaterThanOrEqual(4.5);
  expect(css).toMatch(/::placeholder { color: var\(--muted\); opacity: 1; }/);
});

it('the page is dark in a light theme of the editor too, and so is what the browser draws in it', () => {
  const root = css.slice(css.indexOf(':root')).split('}')[0];
  expect(root).toMatch(/color-scheme: dark;/);
  const t = tokens(':root');
  expect(ratio(t.muted, t.ground)).toBeGreaterThanOrEqual(3);
  expect(root).toContain('scrollbar-color: var(--muted) var(--ground);');
});

it.each([['the VS Code class', 'body.vscode-high-contrast,'], ['the system setting', '@media (prefers-contrast: more)']])('high contrast by %s: text at 7 to 1, lines at 3 to 1', (_n, from) => {
  const t = tokens(from);
  for (const name of ['text', 'text-2', 'muted', 'nav', 'accent', 'warn', 'ok', 'error', 'violet']) for (const on of ['ground', 'panel', 'selected']) expect(ratio(t[name], t[on]), `${name} on ${on}`).toBeGreaterThanOrEqual(name === 'text' || on !== 'selected' ? 7 : 4.5);
  for (const line of ['line', 'line-strong']) expect(ratio(t[line], t.ground), line).toBeGreaterThanOrEqual(3);
  expect(ratio(t['on-accent'], t.accent)).toBeGreaterThanOrEqual(7);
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
