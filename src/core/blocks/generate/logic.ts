import type { BlockPort, Project } from '../../model/types';
import { renderTemplate } from '../../jinja';
import { blockFaults } from '../faults';
import { blockById, blockPath } from '../find';
import { cppType, EXACT_CPP } from '../logic/cpp';
import type { At, CppExpression, CppMemory, Definition } from '../logic/definition';
import { definitionOf } from '../logic/elements';
import { byId } from '../logic/order';
import { logicOf } from '../logic/record';
import { logicFaults, prepare } from '../logic/rules';
import type { BaseType, ElementOptions, LogicElement, Source } from '../logic/types';
import { isFloat } from '../logic/values';
import { stepTimeOf } from '../order';
import { stepsOf } from '../steps';
import { headerContext, headerOf, headerPorts } from './header';
import { LOGIC_TEMPLATE } from './templates/logic';
import { cppNameRefusal } from '../generatedNames';
import { banner, commentLine, typeReport, typeUseFault } from './types';

/**
 * The block header and the code of a logic block (#449). The code does what logic/evaluate.ts does, and reads like code
 * by hand: one variable for each element, in the order in which they are worked out, with its name and ID in a comment.
 * This file names no element. All that an element does comes from its definition, so a new one needs nothing here.
 */

/** Names that the code uses itself, so that no variable can have one. */
const TAKEN = ['in', 'out', 'i', 'each', 'std', 'types', 'icd_blocks', 'Block', 'In', 'Out', 'init', 'step'];

/** How the macros of <cfloat> and <cmath> begin. A variable with such a name could be replaced by one. */
const MACRO_LIKE = /^(FLT|DBL|LDBL|DECIMAL|FP|M|MATH|HUGE)_/;

/** A name of an element as a C++ name, or nothing when nothing of it can be used. */
const plain = (name: unknown): string | undefined => {
  const text = typeof name === 'string' ? name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') : '';
  return text && !cppNameRefusal(text) && !MACRO_LIKE.test(text) ? text : undefined;
};

/** Gives each wish a name that no other has. */
function namer() {
  const used = new Set(TAKEN);
  /** By wish: the number to try next. So thousands of equal wishes do not each begin from 2. */
  const next = new Map<string, number>();
  return (wish: string, more = ''): string => {
    let name = wish;
    if (used.has(name) && more) name = `${wish}_${more}`;
    for (let n = next.get(wish) ?? 2; used.has(name); n++) { name = `${wish}_${n}`; next.set(wish, n + 1); }
    used.add(name);
    return name;
  };
}
type Namer = ReturnType<typeof namer>;

/** The variable of each element: its own name, or that of the first out port that it feeds, or its kind and number. `outs` is in the order of the places. */
function variables(outs: readonly BlockPort[], elements: readonly LogicElement[], ends: ReadonlyMap<string, Source>, name: Namer): Map<string, string> {
  const inOrder = byId(elements);
  const feeds = new Map<string, string>();
  for (const port of outs) {
    const from = ends.get(port.id);
    if (from && 'element' in from && !feeds.has(from.element)) feeds.set(from.element, port.name);
  }
  const out = new Map<string, string>();
  const number = (id: string) => /\d+$/.exec(id)?.[0] ?? plain(id) ?? '';
  // Names that a person gave come first, so that no other takes one of them away.
  for (const wish of [(e: LogicElement) => plain(e.name), (e: LogicElement) => plain(feeds.get(e.id)), (e: LogicElement) => `${e.kind.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${number(e.id)}`]) {
    for (const e of inOrder) {
      const wished = out.has(e.id) ? undefined : wish(e);
      if (wished) out.set(e.id, name(wished, number(e.id)));
    }
  }
  return out;
}

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const braces = (values: readonly string[]) => `{{${values.join(', ')}}}`;
const allSame = (list: readonly unknown[]) => list.every((x) => JSON.stringify(x) === JSON.stringify(list[0]));
const loop = (n: number, lines: readonly string[]) => [`  for (std::size_t i = 0U; i < ${n}U; ++i) {`, ...lines.map((l) => `    ${l}`), '  }'];
const typeOfValues = (base: BaseType, length: number | undefined) => (length === undefined ? cppType(base) : `std::array<${cppType(base)}, ${length}>`);

/** More ports than this are taken in groups of as many. As one expression, 20,000 crash clang, and GCC takes minutes. */
const LONG = 64;

/** One line of the code that goes into a port: the name of its variable, and whether that is a vector. */
interface Operand { name: string; base: BaseType; length: number | undefined }
const at = (o: Operand, index: number | string) => (o.length === undefined ? o.name : `${o.name}[${index}]`);

interface Made {
  /** Lines of the private part of the class. */
  members: string[];
  init: string[];
  step: string[];
  /** For a delayed element: lines that come after all elements. */
  after: string[];
}

interface Element {
  e: LogicElement;
  definition: Definition<ElementOptions>;
  /** What it gives. */
  gives: { base: BaseType; length?: number };
  /** What goes into its ports. */
  operands: Operand[];
  variable: string;
  /** Nothing reads it. */
  unused: boolean;
  dt: number;
}

/**
 * The lines for all places of a vector: one loop when they are the same for each, and otherwise place by place.
 * `lines` gets the index, as it stands in the code.
 */
function places(n: number | undefined, lines: (place: number, index: string) => readonly string[]): string[] {
  if (n === undefined) return lines(0, '0U').map((l) => `  ${l}`);
  const looped = range(n).map((place) => lines(place, 'i'));
  if (allSame(looped)) return loop(n, looped[0]);
  return range(n).flatMap((place) => lines(place, `${place}U`).map((l) => `  ${l}`));
}

function elementCode({ e, definition, gives, operands, variable, unused, dt }: Element, name: Namer): Made {
  const made: Made = { members: [], init: [], step: [], after: [] };
  // One port with a vector gives one value: then each place of the vector is a value of its own.
  const gathered = definition.gathers && operands.length === 1 && operands[0].length !== undefined;
  const types = gathered ? range(operands[0].length!).map(() => operands[0].base) : operands.map((o) => o.base);
  const here = (place: number): At<ElementOptions> => ({ options: e, types, place, dt });

  const unusedMark = unused ? '[[maybe_unused]] ' : '';
  const type = typeOfValues(gives.base, gives.length);
  const result = (index: string) => (gives.length === undefined ? variable : `${variable}[${index}]`);

  // Many ports: the same loop, over the ports in groups, with one line for each group.
  if ('expression' in definition.cpp && definition.cpp.loop && !gathered && operands.length > LONG) {
    const { start, next, end } = definition.cpp.loop;
    const so = result('i');
    const lines = [`${so} = ${start};`, ...range(Math.ceil(operands.length / LONG)).map((k) => `for (const ${cppType(types[0])} each : {${operands.slice(k * LONG, (k + 1) * LONG).map((o) => at(o, 'i')).join(', ')}}) { ${so} = ${next(so, 'each')}; }`), ...(end ? [`${so} = ${end(so)};`] : [])];
    // All places do the same, so they need not be compared.
    made.step.push(`  ${unusedMark}${type} ${variable}{};`, ...(gives.length === undefined ? lines.map((l) => `  ${l}`) : loop(gives.length, lines)));
    return made;
  }

  // A compiler warns when a value is compared with itself, so a value at two ports gets a second name. Not for floating
  // point, where that is how a NaN is found.
  const ports = operands.map((o, i) => {
    if (isFloat(o.base) || !operands.slice(0, i).some((x) => x.name === o.name)) return o;
    const copy = name(`${o.name.replace('in.', '')}_again`);
    made.step.push(`  const ${typeOfValues(o.base, o.length)} ${copy} = ${o.name};`);
    return { ...o, name: copy };
  });
  const values = (index: number | string) => (gathered ? range(ports[0].length!).map((k) => at(ports[0], `${k}U`)) : ports.map((o) => at(o, index)));
  if ('expression' in definition.cpp) {
    const cpp: CppExpression<ElementOptions> = definition.cpp;
    const n = gives.length;
    if (gathered && cpp.loop) {
      const { start, next, end } = cpp.loop;
      made.step.push(`  ${unusedMark}${type} ${variable} = ${start};`, ...loop(ports[0].length!, [`${variable} = ${next(variable, at(ports[0], 'i'))};`]), ...(end ? [`  ${variable} = ${end(variable)};`] : []));
      return made;
    }
    const owns = range(n ?? 1).map((place) => cpp.own?.(here(place)));
    const own = name(`${variable}_value`);
    const ownList = !allSame(owns);
    const expression = (place: number, index: string) => cpp.expression(values(index), here(place), ownList ? `${own}[${index}]` : own);
    const word = new RegExp(`\\b${own}\\b`);
    if (owns[0] !== undefined && range(n ?? 1).some((place) => word.test(expression(place, 'i')))) {
      made.step.push(`  const ${typeOfValues(types[0], ownList ? n : undefined)} ${own}${ownList ? braces(owns as string[]) : ` = ${owns[0]}`};`);
    }
    if (n === undefined) made.step.push(`  ${unusedMark}const ${type} ${variable} = ${expression(0, '0U')};`);
    // Values that are written in the element, and no port.
    else if (!ports.length && !range(n).every((place) => expression(place, 'i') === expression(0, 'i'))) made.step.push(`  ${unusedMark}const ${type} ${variable}${braces(range(n).map((place) => expression(place, `${place}U`)))};`);
    else made.step.push(`  ${unusedMark}${type} ${variable}{};`, ...places(n, (place, index) => [`${result(index)} = ${expression(place, index)};`]));
    return made;
  }

  const cpp: CppMemory<ElementOptions> = definition.cpp;
  const length = gives.length;
  // Before the first step all places of a vector are the same, as in the evaluator.
  const fields = cpp.fields(here(0));
  const members = new Map(fields.map((f) => [f.name, name(`${variable}_${f.name}`)]));
  for (const f of fields) {
    const member = members.get(f.name)!;
    // The same start at the member and in init(), so that a forgotten init() changes nothing.
    made.members.push(length === undefined ? `  ${f.type} ${member} = ${f.start};` : `  std::array<${f.type}, ${length}> ${member} = types::icd_detail::filled<${f.type}, ${length}>(${f.start});`);
    made.init.push(`  ${length === undefined ? `${member} = ${f.start}` : `${member}.fill(${f.start})`};`);
  }
  const field = (index: string) => (f: string) => (length === undefined ? members.get(f)! : `${members.get(f)!}[${index}]`);
  const delayed = cpp.after !== undefined;
  made.step.push(`  ${unusedMark}${type} ${variable}{};`, ...places(length, (place, index) => cpp.lines(delayed ? [] : values(index), result(index), field(index), here(place))));
  if (cpp.after) made.after.push(...places(length, (place, index) => cpp.after!(values(index), field(index), here(place))));
  return made;
}

/** Why an element has a type that generated code cannot use. */
function typeFault(p: Project, blockId: string): string | undefined {
  const types = typeReport(p);
  for (const e of byId(blockById(p, blockId)?.logic?.elements ?? [])) {
    const why = e.type && typeUseFault(e.type, types);
    if (why) return `Element ${e.name ?? e.id} ${why}.`;
  }
  return undefined;
}

/** The header and the code of a logic block, or why there is none. `source` is the text of icd.source. */
export function logicCode(p: Project, blockId: string, source: string): { header: string; code: string } | { leftOut: string } {
  // The kind of the block, and not of an element: this file names none.
  const { kind: blockKind } = blockById(p, blockId) ?? {};
  if (blockKind !== 'logic') return { leftOut: `There is no logic block ${blockId}.` };
  const checked = headerContext(p, blockId, source);
  if ('leftOut' in checked) return checked;
  const path = blockPath(p, blockId);
  const leftOut = (why: string) => ({ leftOut: `Block ${path.join('/')} is not generated. ${why}` });
  const logic = logicOf(p, blockId);
  const dt = stepTimeOf(p, blockId);
  // Both: the errors of Checks that every kind of block has, and all that keeps the diagram from running.
  const wrong = blockFaults(p, blockId)[0] ?? typeFault(p, blockId) ?? logicFaults(logic, dt)[0]?.text;
  if (wrong) return leftOut(wrong);

  const { elements, feeds, shapes, ends } = prepare(logic);
  const name = namer();
  // By their places, and not as the lists stand, which a Git merge can change.
  const outPorts = headerPorts(p, blockById(p, blockId)!).out;
  const variable = variables(outPorts, elements, ends, name);
  const inPorts = new Map(logic.inputs.map((x) => [x.id, x]));
  const operand = (s: Source): Operand => {
    if ('port' in s) { const port = inPorts.get(s.port)!; return { name: `in.${port.name}`, base: port.type!.base, length: port.type!.length }; }
    const { base, length } = shapes.get(s.element)!;
    return { name: variable.get(s.element)!, base, length };
  };
  const read = new Set([...[...feeds.values()].flat(), ...ends.values()].flatMap((s) => (s && 'element' in s ? [s.element] : [])));

  const all: Made = { members: [], init: [], step: [], after: [] };
  for (const e of elements) {
    const definition = definitionOf(e)!;
    const label = `${definition.name}${e.name === undefined ? '' : ` "${e.name}"`} (${e.id}): ${definition.face(e)}`;
    // A time is counted in steps, which are worked out here.
    const seconds = definition.time?.(e);
    const steps = seconds === undefined ? '' : `. ${seconds} s is reached ${stepsOf(seconds, dt)} steps of ${dt} s after a change`;
    // Without a rate there is no element with a time, and no other one looks at dt.
    const made = elementCode({ e, definition, gives: shapes.get(e.id)!, operands: (feeds.get(e.id) as Source[]).map(operand), variable: variable.get(e.id)!, unused: !read.has(e.id), dt: dt ?? 1 }, name);
    const comment = `  // ${commentLine(label + steps)}`;
    if (made.members.length) all.members.push(comment, ...made.members);
    all.init.push(...made.init);
    all.step.push(comment, ...made.step);
    if (made.after.length) all.after.push(comment, ...made.after);
  }

  const outs = outPorts.length ? ['  // Out ports', ...outPorts.map((x) => `  out.${x.name} = ${operand(ends.get(x.id)!).name};`)] : [];
  const step = [...all.step, ...(all.after.length ? ['  // What is kept for the next step', ...all.after] : []), ...outs];
  const text = step.join('\n');
  const head = headerOf(p, blockId, source, { includes: all.members.length ? ['<array>', '<cstdint>'] : [], privateLines: all.members });
  if ('leftOut' in head) return head;
  return {
    header: head.text,
    code: renderTemplate(LOGIC_TEMPLATE, {
      banner: banner(`Block ${path.join('/')}`, source),
      dt: dt === undefined ? '' : String(dt),
      header: `icd_blocks/${path.join('/')}.hpp`,
      exact: [...EXACT_CPP],
      namespace: ['icd_blocks', ...path].join('::'),
      init: all.init,
      step: [...(['in', 'out'] as const).filter((x) => !new RegExp(`\\b${x}\\.`).test(text.replace(/^ *\/\/.*$/gm, ''))).map((x) => `  static_cast<void>(${x});`), ...step],
    }),
  };
}
