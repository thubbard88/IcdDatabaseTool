import type { Bus, CodeField, CodeRange, Frame, Layout, LayoutField, Project, Signal } from './model/types';
import { payloadLimit } from './framing';
import { codeEntries, codeSpan, rangeOfCodes, representable, UNIT } from './onWire';
import { payloadProblem, payloadRule, valueOf } from './protocols';
import { signalById } from './routing';

export { codeSpan, payloadLimit, rangeOfCodes, representable };

/** Whether frames, layouts and encodings can hold what they are said to. */

export const layoutBits = (l: Layout) => l.total * UNIT[l.unit];

/** What is wrong with a frame's size and the bounds of its fields. */
export function boundsProblems(bus: Bus, f: Frame): string[] {
  const out: string[] = [];
  const bytes = f.payloadBytes ?? valueOf(payloadRule(bus.protocol))?.fixed?.bytes;
  const size = payloadProblem(bus, f.payloadBytes);
  if (size) out.push(size);
  if (bytes !== undefined && f.code && f.code.bytes !== bytes) out.push(`Generated code declares ${f.code.bytes} bytes, but the frame carries ${bytes}.`);
  const l = f.layout;
  if (!l) return out;
  const total = layoutBits(l);
  if (!(l.total > 0) || !Number.isInteger(l.total)) out.push(`Layout size is ${l.total} ${l.unit}s.`);
  if (bytes !== undefined && total > bytes * 8) out.push(`Layout is ${total} bits, but the frame carries ${bytes * 8}.`);
  // Positions are counted from zero here; the origin only changes the number shown.
  for (const x of l.fields) {
    if (!Number.isInteger(x.start) || x.start < 0) out.push(`${x.name} starts at ${l.unit} ${x.start}, before the frame.`);
    else if (!Number.isInteger(x.len) || x.len <= 0) out.push(`${x.name} is ${x.len} ${l.unit}s long.`);
    else if (x.start + x.len > l.total) out.push(`${x.name} ends at ${l.unit} ${x.start + x.len}, past the ${l.total} ${l.unit}s of the layout.`);
    for (const c of codeEntries(x)) {
      if (c.startBit === undefined && c.bitLength === undefined) continue;
      const { start, width } = codeSpan(l, x, c);
      if (!Number.isInteger(start) || start < 0) out.push(`${x.name}: code entry ${c.name} starts at bit ${start}, before the frame.`);
      else if (!Number.isInteger(width) || width <= 0) out.push(`${x.name}: code entry ${c.name} is ${width} bits long.`);
      else if (start + width > total) out.push(`${x.name}: code entry ${c.name} ends at bit ${start + width}, past the ${total} bits of the layout.`);
    }
  }
  return out;
}

export interface Assessment {
  status: 'fits' | 'fails' | 'unassessed';
  /** Why it fails, with required and achievable values; or why it could not be judged. */
  reasons: string[];
}

const show = (n: number) => String(Number(n.toPrecision(9))).replace('-', '−');

/** First and last raw count that stand for the signal's functional range. */
export function validCounts(s: Signal, c: CodeField): CodeRange | undefined {
  if (s.type === 'bool') return { from: 0, to: 1 };
  if (s.min === undefined || s.max === undefined || !/^[ui]/.test(c.raw) || c.scale === 0) return undefined;
  const ends = [s.min, s.max].map((v) => (v - (c.offset ?? 0)) / (c.scale ?? 1)).sort((a, b) => a - b);
  // Both ends of the range have to be sent, so round outwards, less the noise of decimal scales.
  return { from: Math.floor(ends[0] + 1e-6), to: Math.ceil(ends[1] - 1e-6) };
}

/** Invalid and reserved counts that also stand for a value of the signal. */
export function codeClashes(s: Signal, c: CodeField): string[] {
  const listed = s.type === 'enum' ? (s.enumValues ?? []).filter((v) => !v.reserved).map((v): CodeRange => ({ from: v.value, to: v.value })) : [validCounts(s, c)].filter((x) => !!x);
  const set = [...(c.invalid ?? []).map((n) => ({ what: 'invalid', from: n, to: n })), ...(c.reserved ?? []).map((r) => ({ what: 'reserved', ...r }))];
  return set.flatMap((x) => (listed.some((v) => x.from <= v.to && v.from <= x.to) ? [`count ${rangeOfCodes(x)} is set as ${x.what} but also stands for a value of the signal`] : []));
}

/** What one raw count means to a receiver. */
export function decodeRaw(s: Signal, c: CodeField, raw: number): { kind: 'value' | 'invalid' | 'reserved' | 'outside'; text: string } {
  if (c.invalid?.includes(raw)) return { kind: 'invalid', text: 'Invalid' };
  if (c.reserved?.some((r) => raw >= r.from && raw <= r.to)) return { kind: 'reserved', text: 'Reserved' };
  const named = s.enumValues?.find((v) => v.value === raw) ?? (s.type === 'bool' && (raw === 0 || raw === 1) ? { name: String(raw === 1), reserved: false } : undefined);
  if (s.type === 'enum' || s.type === 'bool') return !named ? { kind: 'outside', text: 'No meaning defined' } : named.reserved ? { kind: 'reserved', text: `Reserved, ${named.name}` } : { kind: 'value', text: named.name };
  const value = Number((raw * (c.scale ?? 1) + (c.offset ?? 0)).toPrecision(9));
  const text = `${show(value)}${s.unit ? ' ' + s.unit : ''}`;
  const ok = validCounts(s, c);
  return ok && (raw < ok.from || raw > ok.to) ? { kind: 'outside', text: `${text}, outside the functional range` } : { kind: 'value', text };
}

/** What a field reaches, where that is less than the range of the signal in it. Undefined where it holds the range, or nothing says. */
export function rangeShort(s: Signal, l: Layout, f: LayoutField, c: CodeField | undefined): { min: number; max: number } | undefined {
  if (!c || s.type === 'bool' || s.type === 'enum' || s.min === undefined || s.max === undefined || c.scale === 0) return undefined;
  const { width } = codeSpan(l, f, c);
  const range = width > 0 ? representable(c, width) : undefined;
  // A millionth of a count absorbs decimal scales such as 0.001 that binary cannot hold exactly.
  const slack = Math.abs(c.scale ?? 1) * 1e-6;
  return range && (s.min < range.min - slack || s.max > range.max + slack) ? { min: range.min, max: range.max } : undefined;
}

/** Checks one signal's encoding against its range and resolution. */
export function assess(s: Signal, l: Layout, f: LayoutField, c: CodeField | undefined): Assessment {
  const unassessed = (why: string): Assessment => ({ status: 'unassessed', reasons: [why] });
  if (!c) return unassessed('the field has no code entry, so its encoding is unknown');
  const { width } = codeSpan(l, f, c);
  if (!(width > 0)) return { status: 'fails', reasons: [`it has ${width} bits`] };
  const unit = s.unit ? ' ' + s.unit : '';
  const scale = c.scale ?? 1;
  if (scale === 0) return { status: 'fails', reasons: ['its scale is zero'] };
  const clashes = codeClashes(s, c);
  const clashed: Assessment = { status: 'fails', reasons: clashes };
  if (s.type === 'bool') return clashes.length ? clashed : { status: 'fits', reasons: [] };
  const range = representable(c, width);
  if (s.type === 'enum') {
    if (clashes.length) return clashed;
    if (!s.enumValues?.length) return unassessed('its enumeration has no values');
    if (!range) return unassessed(`raw type ${c.raw} on ${width} bits is not supported`);
    const values = s.enumValues.map((v) => v.value);
    const bad = values.filter((v) => v < range.min || v > range.max);
    return bad.length ? { status: 'fails', reasons: [`value ${bad.join(', ')} is outside ${show(range.min)} to ${show(range.max)}`] } : { status: 'fits', reasons: [] };
  }
  if (!range) return clashes.length ? clashed : unassessed(`raw type ${c.raw} on ${width} bits is not supported`);
  const reasons: string[] = [];
  const missing: string[] = [];
  if (s.min === undefined || s.max === undefined) missing.push('it has no numeric range');
  else {
    // A millionth of a count absorbs decimal scales such as 0.001 that binary cannot hold exactly.
    const slack = Math.abs(scale) * 1e-6;
    if (s.min < range.min - slack) reasons.push(`it needs ${show(s.min)}${unit} but the lowest it can hold is ${show(range.min)}${unit}`);
    if (s.max > range.max + slack) reasons.push(`it needs ${show(s.max)}${unit} but the highest it can hold is ${show(range.max)}${unit}`);
  }
  const required = s.resolution === undefined || s.resolution.trim() === '' ? NaN : Number(s.resolution);
  if (!(required > 0)) missing.push('it has no required resolution');
  else {
    const step = Math.max(range.step(s.min ?? 1), range.step(s.max ?? 1));
    if (step > required * (1 + 1e-9)) reasons.push(`it needs steps of ${show(required)}${unit} but each count is ${show(step)}${unit}`);
  }
  // The range comes first: codes often clash only because the range no longer fits.
  reasons.push(...clashes);
  if (reasons.length) return { status: 'fails', reasons };
  return missing.length ? { status: 'unassessed', reasons: missing } : { status: 'fits', reasons: [] };
}

/** The figures of an encoding whose only fault is that its step is coarser than required. */
export function coarseStep(got: Assessment): { required: string; step: string } | undefined {
  const [, required, step] = (got.reasons.length === 1 && /^it needs steps of (.+) but each count is (.+)$/.exec(got.reasons[0])) || [];
  return required ? { required, step: step! } : undefined;
}

/** Every signal in the layout of a frame, with how its encoding holds it. */
export function assessFrame(p: Project, f: Frame, needs: (s: Signal) => Signal = (s) => s): { field: LayoutField; signal: Signal; got: Assessment }[] {
  const { layout } = f;
  return layout?.fields.flatMap((field) => {
    const entries = codeEntries(field);
    return (entries.length ? entries : [undefined]).flatMap((c) => {
      const signal = signalById(p, c?.signalId ?? field.signalId ?? '');
      return signal ? [{ field, signal, got: assess(needs(signal), layout, field, c) }] : [];
    });
  }) ?? [];
}
