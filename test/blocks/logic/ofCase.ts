import { caseType, type ElementCase } from '../../../src/core/blocks/logic/cases';
import { type Definition, FIRST_NEED, GROUPS } from '../../../src/core/blocks/logic/definition';
import type { ElementOptions } from '../../../src/core/blocks/logic/elements';
import { startLogic, stepElements } from '../../../src/core/blocks/logic/evaluate';
import { logicFaults, prepare } from '../../../src/core/blocks/logic/rules';
import type { Logic, LogicElement, Scalar, Value } from '../../../src/core/blocks/logic/types';
import { isEnumeration } from '../../../src/core/blocks/logic/values';
import { rowsOf } from './logicTrace';

/** What a definition has to have, and whether its cases are right (#448). It names no element, so a new one needs nothing here. */

export type AnyDefinition = Definition<ElementOptions>;
type AnyCase = ElementCase<ElementOptions>;

export const optionsOf = (d: AnyDefinition, c: AnyCase) => ({ kind: d.kind, ...c.options }) as ElementOptions;
/** The element of a case by itself, in a block. */
export function logicOfCase(d: AnyDefinition, c: AnyCase): Logic {
  const inputs = c.in.map((t, i) => ({ id: `p${i + 1}`, name: `p${i + 1}`, type: caseType(t) }));
  return { inputs, outputs: [], elements: [{ id: 'e', ...optionsOf(d, c) } as LogicElement], lines: inputs.map((p, i) => ({ id: `l${i}`, from: { port: p.id }, to: { element: 'e', at: i + 1 } })) };
}

/** All NaN are the same, and no element can tell 0 from -0. */
export const same = (a: Scalar, b: Scalar) => a === b || (Number.isNaN(a) && Number.isNaN(b));
const listOf = (v: Value): readonly Scalar[] => (Array.isArray(v) ? v : [v as Scalar]);

/** The rows of a case that the evaluator does not give, or what else is wrong with the case. */
export function wrongIn(d: AnyDefinition, c: AnyCase): string[] {
  const it = `${d.kind}, "${c.says}" ${JSON.stringify(c.options)}`;
  const logic = logicOfCase(d, c), dt = c.dt ?? 1;
  const faults = logicFaults(logic, dt);
  if (faults.length) return faults.map((f) => `${it}: ${f.text}`);
  const { base, length } = prepare(logic).shapes.get('e')!, out = caseType(c.out);
  const gives = `${isEnumeration(base) ? base.name : base}${length === undefined ? '' : `[${length}]`}`;
  if (gives !== c.out || (isEnumeration(out.base) && isEnumeration(base) && out.base.id !== base.id)) return [`${it}: it gives ${gives}, and not ${c.out}.`];
  let memory = startLogic(logic, dt);
  return rowsOf(c).flatMap((row, i) => {
    const now = stepElements(logic, memory, Object.fromEntries(row.in.map((v, n) => [`p${n + 1}`, v])), dt);
    memory = now.memory;
    const got = now.of({ element: 'e' }), want = listOf(row.out);
    return got.length === want.length && got.every((v, n) => same(v, want[n])) ? [] : [`${it}: row ${i + 1}, "${c.rows[i]}", gives ${got.join(', ')}.`];
  });
}

const textOf = (v: unknown) => (Array.isArray(v) ? String(v[0]) : String(v));

/** What a definition lacks, in sentences. */
export function lacks(d: AnyDefinition): string[] {
  const found: string[] = [];
  const need = (ok: unknown, what: string) => { if (!ok) found.push(what); };
  // The typecheck asks for most parts. This also finds one that is there and empty.
  const options = Object.keys(d.options), controls = (d.controls ?? {}) as Record<string, { label: string; choices?: readonly string[] } | undefined>;
  const cases: readonly AnyCase[] = d.cases ?? [];
  need(d.name?.trim(), 'a name');
  need(GROUPS.includes(d.group), 'a group of the palette');
  need(d.help?.text?.trim(), 'a help text');
  need(!d.memory || d.help?.limits?.trim(), 'a help text about the first step');
  need(d.need === FIRST_NEED || d.need === `logic-element-${d.kind}`, `a need name: "${FIRST_NEED}" or "logic-element-${d.kind}"`);
  need(cases.length && cases.every((c) => c.rows.length), 'cases with rows');
  for (const option of options) {
    need(controls[option]?.label.trim(), `a control for the option "${option}"`);
    const used = new Set(cases.flatMap((c) => (Object.hasOwn(c.options, option) ? [textOf((c.options as Record<string, unknown>)[option])] : [])));
    need(used.size, `a case with the option "${option}"`);
    for (const choice of controls[option]?.choices ?? []) need(used.has(choice), `a case with "${choice}" for the option "${option}"`);
  }
  for (const c of cases) need(d.face(optionsOf(d, c)).trim(), `a text on the element for the case "${c.says}"`);
  if (d.portNames) need(d.portNames.length === d.ports, 'a name for each port, and no more');
  if (d.ports === 'inputs') {
    need(options.includes('inputs'), 'the option "inputs"');
    need(cases.some((c) => c.in.length === 1 && c.in[0].endsWith(']')), 'a case with one port and a vector');
    need(cases.some((c) => c.in.length > 1 && new Set(c.in).size > 1), 'a case with a vector and one value');
  }
  if (d.memory) need(cases.some((c) => c.rows.length > 2), 'a case with more than two steps');
  if (d.time) need(cases.every((c) => c.dt), 'the time of a step in each case');
  // With memory it has fields in C++, without it an expression. A delayed one reads its ports at the end.
  need('fields' in d.cpp === (d.memory !== undefined), 'C++ that remembers, just when the element does');
  need('after' in d.cpp === (d.memory?.delayed !== undefined), 'C++ for the end of the step, just when the element is delayed');
  return found;
}

/** The kinds that a file names: as a text, or as the key of an object. Comments may name them. */
export function kindsIn(code: string, kinds: readonly string[]): string[] {
  const plain = code.replace(/\/\*[^]*?\*\/|(?<!:)\/\/.*$/gm, '');
  return kinds.filter((k) => new RegExp(`(['"\`])${k}\\1|(?:^|[{,;])\\s*(?:readonly\\s+)?${k}\\??\\s*(?::|,|\\}|=(?!=))`, 'm').test(plain));
}
