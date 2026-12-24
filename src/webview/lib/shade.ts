/**
 * Colours that a project stores, of its buses and signals, as they are drawn. They were chosen for a dark page. On a light one
 * each has a darker shade of the same hue, worked out here from the colour alone, so that a colour always has the same one. What
 * is stored never changes, and neither do exports.
 *
 * Both shades go into the style, and the token `--as-stored` of theme.css says which one shows: 100% on a dark page and 0% on a
 * light one. A change of the theme therefore needs no drawing.
 */

type Rgb = [number, number, number];
/** Lightness 0 to 1, chroma, and hue in radians, in OKLCH, where equal steps look equal. */
type Lch = [number, number, number];

const HEX = /^#[0-9a-f]{6}$/i;
const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Contrast of two colours, 1 to 21, as WCAG defines it. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [a, b].map((x) => { const [r, g, bl] = parse(x).map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; }).sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function lchOf(hex: string): Lch {
  const [r, g, b] = parse(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
}

/** The nearest colour of the screen: chroma gives way where there is none that strong. */
function hexOf([L, C, h]: Lch): string {
  for (let c = C; ; c = c > 0.004 ? c - 0.004 : 0) {
    const [A, B] = [c * Math.cos(h), c * Math.sin(h)];
    const [l, m, s] = [L + 0.3963377774 * A + 0.2158037573 * B, L - 0.1055613458 * A - 0.0638541728 * B, L - 0.0894841775 * A - 1.291485548 * B].map((x) => x ** 3);
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c === 0 || rgb.every((v) => v >= -0.0001 && v <= 1.0001)) return `#${rgb.map((v) => Math.round(255 * fromLinear(Math.min(1, Math.max(0, v)))).toString(16).padStart(2, '0')).join('')}`;
  }
}

/** What has to be legible in a stored colour, or on it. */
const READS = 4.5;
/** The lightest ground on a dark page, and the darkest on a light one: the row that is selected. test/contrast.test.ts holds them to theme.css. */
export const DARK_GROUND = '#1f2126';
export const LIGHT_GROUND = '#d9e6f7';

function onDark(color: string): string {
  let [L, C, h] = lchOf(color);
  let out = color;
  while (contrast(out, DARK_GROUND) < READS && L < 1) out = hexOf([L += 0.01, C, h]);
  return out;
}

function onLight(color: string): string {
  if (contrast(color, LIGHT_GROUND) >= READS) return color;
  const [L, C, h] = lchOf(color);
  // A faint colour stays faint, or sand would turn into orange.
  const strong = C < 0.06 ? C * 0.8 : Math.min(C * 1.35, 0.2);
  let most = 0.6;
  while (contrast(hexOf([most, strong, h]), LIGHT_GROUND) < READS) most -= 0.005;
  // A lighter colour stays the lighter one, which keeps those of like hue apart.
  const own = Math.min(1, Math.max(0, (L - 0.7) / 0.18));
  return hexOf([most - 0.13 * (1 - own), strong, h]);
}

const known = new Map<string, { dark: string; light: string }>();
/** The two shades of a stored colour. */
export function shadesOf(color: string): { dark: string; light: string } {
  const key = color.toLowerCase();
  let out = known.get(key);
  if (!out) known.set(key, out = { dark: onDark(key), light: onLight(key) });
  return out;
}

const either = (dark: string, light: string) => `color-mix(in srgb, ${dark} var(--as-stored), ${light})`;

/** A stored colour, for lines, dots and text, and as the ground of text in `--on-color`. Anything but a stored colour stays as it is. */
export function shade(color: string): string {
  if (!HEX.test(color)) return color;
  const { dark, light } = shadesOf(color);
  return either(dark, light);
}

/** The light ground for a stored one, which is dark: a hint of the same hue, or that of a panel when it has none. */
export function tintOf(fill: string): string | undefined {
  const [, C, h] = lchOf(fill);
  return C < 0.015 ? undefined : hexOf([0.94, Math.min(0.035, C * 0.6), h]);
}
/** A stored ground, below `--text` or a stored colour. */
export const tint = (fill: string): string => (HEX.test(fill) ? either(fill, tintOf(fill) ?? 'var(--panel)') : fill);
