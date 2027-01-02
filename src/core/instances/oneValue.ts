import { keyOf, same } from '../diff';
import type { ChartAction, Design } from '../model/types';
import { usesHardware } from './hardware';
import type { HardwareUse, InstanceDesign, InterfaceDefinition, InterfaceRevision, SharedAnalog, SupplierSheet } from './types';

/**
 * What counts as one value when two people changed it at the same time. Half of what one entered and half of what the
 * other did is something that nobody entered, and nothing would ask about it: a need for sources, what an LRU has for
 * itself of its hardware with the reason, a contact, a range or a scaling of a description, and a sheet of a supplier.
 * Of blocks the groups are in docs/design/software-blocks.md, "Fields that are one value".
 * Different ones of these are still combined without a question.
 */

type Seen = Pick<InstanceDesign, 'interfaces' | 'realizations' | 'discreteLinks' | 'connectors'> & Pick<Design, 'sourceNeeds' | 'blocks' | 'blockTypes'>;
/** `whole` and `units` as `merge` of core/diff.ts takes them. */
export interface OneValue { whole: string[][]; units: string[][][] }

/** The same element in the three versions, for those that both people changed and still have. Lists that one of them left alone are not looked at. */
function* changedByBoth<T>(list: string, [base, local, disk]: readonly (readonly T[] | undefined)[]): Generator<{ key: string; three: [T, T, T] }> {
  if (!base || !local || !disk || base === local || base === disk) return;
  const by = (xs: readonly T[]) => new Map(xs.map((x) => [keyOf(list, x), x]));
  const [own, theirs] = [by(local), by(disk)];
  for (const was of base) {
    const key = keyOf(list, was);
    const [l, d] = [own.get(key), theirs.get(key)];
    if (key !== undefined && l !== undefined && d !== undefined && l !== was && d !== was && !same(l, was) && !same(d, was)) yield { key, three: [was, l, d] };
  }
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The fields of a record whose value is a record of its own, as a range is. Each is one value. */
const records = (path: string[], three: readonly unknown[]): string[][] => {
  const [was, ...now] = three.map((x) => (isObj(x) ? x : {}));
  return Object.keys(was).filter((k) => isObj(was[k]) && now.every((x) => !same(x[k], was[k]))).map((k) => [...path, k]);
};

/** What an LRU has for itself is said against one part in one mode. Where one of the two chose another, it is one choice with that. */
function ofUse(path: string[], three: readonly (HardwareUse | undefined)[]): string[][] {
  const [was, ...now] = three;
  if (!was || now.some((x) => same(x, was))) return [];
  if (now.some((x) => x?.of !== was.of || x.mode !== was.mode)) return [path];
  return [...changedByBoth('own', three.map((x) => x?.own))].map(({ key }) => [...path, 'own', key]);
}

/** Groups of values in an end, each of which is one: "errors.offset". */
const GROUPS = ['errors', 'filter'] as const;
function ofMode(path: string[], three: readonly SharedAnalog['modes'][number][]): string[][] {
  // Volts or milliamperes: every figure of the mode means something else.
  if (three.some((x) => x.quantity !== three[0].quantity)) return [path];
  const end = [...path, 'end'];
  return [
    ...records(path, three).filter((p) => p.at(-1) !== 'end'),
    ...records(end, three.map((x) => x.end)).filter((p) => !(GROUPS as readonly string[]).includes(p.at(-1)!)),
    ...GROUPS.flatMap((g) => records([...end, g], three.map((x) => x.end[g]))),
  ];
}
function ofHardware(path: string[], three: readonly InterfaceRevision[]): string[][] {
  const [connectors, discretes, analog] = [three.map((r) => r.hardware?.connectors), three.map((r) => r.hardware?.discretes), three.map((r) => r.hardware?.analog)];
  const at = (list: string, key: string) => [...path, 'hardware', list, key];
  return [
    ...[...changedByBoth('connectors', connectors)].flatMap(({ key, three: x }) => records([...at('connectors', key), 'pins'], x.map((c) => c.pins))),
    ...[...changedByBoth('discretes', discretes)].flatMap(({ key, three: x }) => [...changedByBoth('wires', x.map((c) => c.wires))].flatMap((w) => records([...at('discretes', key), 'wires', w.key], w.three))),
    ...[...changedByBoth('analog', analog)].flatMap(({ key, three: x }) => [...changedByBoth('modes', x.map((c) => c.modes))].flatMap((m) => ofMode([...at('analog', key), 'modes', m.key], m.three))),
  ];
}

/**
 * The entries for one sheet of one port. Two issues of a workbook are two files with two checksums, so they are two entries, and
 * the earlier one gives rows to both. Which of the two issues the draft goes by is one question about all of these.
 */
function ofSheets(path: string[], three: readonly InterfaceRevision[]): string[][][] {
  const all = three.map((r) => r.supplierSheets);
  if (!all[0]) return [];
  const sheet = (x: SupplierSheet) => JSON.stringify([x.port, x.sheet]);
  const of = (xs: SupplierSheet[] | undefined, one: string) => (xs ?? []).filter((x) => sheet(x) === one);
  return [...new Set(all.flatMap((xs) => (xs ?? []).map(sheet)))].flatMap((one) => {
    const [was, ...now] = all.map((xs) => of(xs, one));
    if (now.some((x) => same(x, was))) return [];
    // What is new first: that is what the question is about.
    const [had, keys] = [was, now.flat()].map((xs) => xs.map((x) => keyOf('supplierSheets', x)!));
    return [[...new Set([...keys.filter((k) => !had.includes(k)), ...had])].map((key) => [...path, 'supplierSheets', key])];
  });
}

export function oneValues(base: Seen, local: Seen, disk: Seen): OneValue {
  const three = [base, local, disk];
  const out: OneValue = { whole: [], units: [] };
  for (const { key } of changedByBoth('sourceNeeds', three.map((d) => d.sourceNeeds))) out.whole.push(['sourceNeeds', key]);
  if (base.blocks || base.blockTypes) ofSoftware(three, out);
  if (usesHardware(base)) usesOf(three, out);
  if (base.interfaces.some((x) => x.revisions.some((r) => r.hardware || r.supplierSheets))) descriptionsOf(three, out);
  return out;
}

/** These fields are one value. `three` are the versions of the record that has them. */
function together<T extends object>(out: OneValue, path: string[], three: readonly T[], fields: readonly (keyof T & string)[]): void {
  const [was, ...now] = three;
  if (now.every((x) => fields.some((f) => !same(x[f], was[f])))) out.units.push(fields.map((f) => [...path, f]));
}

function ofSoftware(three: Seen[], out: OneValue): void {
  for (const { key, three: b } of changedByBoth('blocks', three.map((d) => d.blocks))) {
    const at = (...path: string[]) => ['blocks', key, ...path];
    together(out, at(), b, ['rateHz', 'startStep']);
    // Contents of one kind in a block of another: nobody made that.
    if (b.some((x) => x.kind !== b[0].kind)) together(out, at(), b, ['kind', 'source', 'chart', 'logic']);
    for (const { key: id, three: x } of changedByBoth('ports', b.map((y) => y.ports))) {
      const port = at('ports', id);
      together(out, port, x, ['from', 'delayed', 'rateChange']);
      together(out, port, x, ['type', 'initial']);
      for (const y of changedByBoth('icd', x.map((z) => z.icd))) out.whole.push([...port, 'icd', y.key]);
      const calls = x.flatMap((y) => y.call ?? []);
      if (calls.length < 3) continue;
      together(out, [...port, 'call'], calls, ['returns']);
      for (const y of changedByBoth('parameters', calls.map((z) => z.parameters))) together(out, [...port, 'call', 'parameters', y.key], y.three, ['type']);
    }
    for (const { key: id, three: x } of changedByBoth('elements', b.map((y) => y.logic?.elements))) {
      const own = new Set(['id', 'name', 'description', 'from']);
      together(out, at('logic', 'elements', id), x, [...new Set(x.flatMap((y) => Object.keys(y) as (keyof typeof y)[]))].filter((k) => !own.has(k)));
    }
    for (const { key: id, three: x } of changedByBoth('transitions', b.map((y) => y.chart?.transitions))) together(out, at('chart', 'transitions', id), x, ['from', 'to', 'condition', 'units']);
    for (const { key: id, three: x } of changedByBoth('states', b.map((y) => y.chart?.states))) for (const when of ['entry', 'during', 'exit'] as const) {
      for (const y of changedByBoth<ChartAction>(when, x.map((z) => z[when]))) together(out, at('chart', 'states', id, when, y.key), y.three, ['port', 'value', 'unit']);
    }
  }
  for (const { key, three: t } of changedByBoth('blockTypes', three.map((d) => d.blockTypes))) {
    const at = (...path: string[]) => ['blockTypes', key, ...path];
    together(out, at(), t, ['header', 'cppName', 'target', 'initial']);
    for (const x of changedByBoth('members', t.map((y) => y.members))) together(out, at('members', x.key), x.three, ['type', 'initial']);
    for (const x of changedByBoth('values', t.map((y) => y.values))) together(out, at('values', x.key), x.three, ['name', 'number']);
  }
}

function usesOf(three: Seen[], out: OneValue): void {
  for (const { key, three: x } of changedByBoth('connectors', three.map((d) => d.connectors))) out.whole.push(...ofUse(['connectors', key, 'use'], x.map((c) => c.use)));
  for (const { key, three: x } of changedByBoth('discreteLinks', three.map((d) => d.discreteLinks))) for (const side of ['sourceUse', 'receiverUse'] as const) out.whole.push(...ofUse(['discreteLinks', key, side], x.map((l) => l[side])));
  for (const { key, three: x } of changedByBoth('realizations', three.map((d) => d.realizations))) {
    for (const c of changedByBoth('channels', x.map((r) => r.channels))) {
      const path = ['realizations', key, 'channels', c.key];
      out.whole.push(...ofUse([...path, 'source', 'use'], c.three.map((y) => y.source.use)));
      for (const r of changedByBoth('receivers', c.three.map((y) => y.receivers))) out.whole.push(...ofUse([...path, 'receivers', r.key, 'use'], r.three.map((y) => y.use)));
    }
  }
}

function descriptionsOf(three: Seen[], out: OneValue): void {
  for (const { key, three: x } of changedByBoth<InterfaceDefinition>('interfaces', three.map((d) => d.interfaces))) {
    for (const r of changedByBoth('revisions', x.map((y) => y.revisions))) {
      const path = ['interfaces', key, 'revisions', r.key];
      out.whole.push(...ofHardware(path, r.three));
      out.units.push(...ofSheets(path, r.three));
    }
  }
}
