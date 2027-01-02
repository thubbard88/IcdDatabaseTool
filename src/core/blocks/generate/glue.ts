import type { BlockPort, DataType, Project, SoftwareBlock } from '../../model/types';
import { renderTemplate } from '../../jinja';
import { once } from '../../once';
import { blockById, blockOfPort, blockPath, childrenOf, portById, portsInOrder } from '../find';
import { ratioOf, resolvedOrder } from '../order';
import { typeOfPort } from '../types';
import { errorOf } from './errors';
import { headerOf, headerPorts, type OwnParts } from './header';
import { GLUE_TEMPLATE } from './templates/glue';
import { banner, byPlace, cppType, initialOf, programOf, typeReport } from './types';
import { producerOf, sourceOf, valueAt, type Found, type Source } from './wiring';

/**
 * The code that calls the blocks inside a parent (section 6 of docs/design/software-blocks.md): `exec.hpp` and `exec.cpp`.
 * One `step`, at the rate of the parent, which calls in the resolved order. No heap, no exceptions, no recursion and no
 * global variables.
 */

const ids = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byName = <T>(all: Map<string, T>): [string, T][] => [...all].sort(([a], [b]) => (a < b ? -1 : 1));

const namespaceOf = (p: Project, id: string): string => ['icd_blocks', ...blockPath(p, id)].join('::');
const fileOf = (p: Project, id: string, name: string): string => `"${['icd_blocks', ...blockPath(p, id)].join('/')}${name}"`;

/** A class block is an object that hand code makes. A chart, a logic block and a parent inside are members of the parent. */
const isObject = (b: SoftwareBlock): boolean => b.kind === 'code' && b.source?.form === 'class';
const isMember = (b: SoftwareBlock): boolean => b.kind !== 'code';

/** One variable of `Signals` or of `Last`. `of` says which value it is: two with one name and another value cannot be. */
interface Variable { of: string; type: DataType; initial: string | undefined; now: string }

/** A value of a type, as an expression: its first value, or `T{}`. */
function valueText(p: Project, type: DataType, initial: string | undefined): string {
  const found = initialOf(p, type, initial) as { text?: string };
  const name = cppType(p, type);
  if (found.text === undefined) return `${name}{}`;
  return type.length === undefined && !found.text.startsWith('types::') ? `${name}{${found.text}}` : found.text;
}

const member = (p: Project, name: string, v: Variable): string => {
  const found = initialOf(p, v.type, v.initial) as { text?: string };
  return `    ${cppType(p, v.type)} ${name}${found.text === undefined ? '{}' : ` = ${found.text}`};`;
};

/** An array is filled in place, as a large one should not be made on the stack first. */
const reset = (p: Project, what: string, v: Variable): string =>
  v.type.length === undefined
    ? `  ${what} = ${valueText(p, v.type, v.initial)};`
    : `  ${what}.fill(${valueText(p, { base: v.type.base, unit: v.type.unit }, v.initial)});`;

interface Plan {
  /** The lines of Parts: name and C++ type. Empty: the block needs none. */
  parts: Map<string, string>;
  /** The names of the blocks inside whose constructor takes parts of its own. A call port of a root can have the name of one that takes none. */
  takesParts: Set<string>;
  /** The blocks inside that are a chart or hold one, by name, in the order of their IDs: those with `stateFault()`. */
  charts: string[];
  signals: Map<string, Variable>;
  last: Map<string, Variable>;
  /** By the name of a block inside: its start and its ratio. */
  counters: Map<string, { start: number; ratio: number }>;
  /** The blocks inside in the order in which they run, each with the two braces of its call. */
  calls: { block: SoftwareBlock; ins: string[]; outs: string[] }[];
  /** What the out ports of the parent get at the end of a step. */
  outs: string[];
  /** The calls from outside that a root hands on to a block inside. */
  functions: { result: string; name: string; parameters: string; call: string }[];
  headers: Set<string>;
  sources: Set<string>;
}

/** The number of a block on the diagram, as `fullOrder` gives it: 2.1 is the first in the second block of the root. */
function numberOf(p: Project, block: SoftwareBlock): string {
  const places: number[] = [];
  for (let b: SoftwareBlock | undefined = block; b?.parent !== undefined; b = blockById(p, b.parent)) places.unshift(resolvedOrder(p, b.parent).order.indexOf(b.id) + 1);
  return places.join('.');
}

/** Only a sentence: why the calling code of a parent cannot be written. */
class Refused extends Error {}

function planOf(p: Project, parent: SoftwareBlock): Plan {
  const plan: Plan = { parts: new Map(), takesParts: new Set(), charts: [], signals: new Map(), last: new Map(), counters: new Map(), calls: [], outs: [], functions: [], headers: new Set(), sources: new Set() };
  const root = parent.parent === undefined;
  const namespace = namespaceOf(p, parent.id);
  const types = typeReport(p);
  const order = resolvedOrder(p, parent.id).order.map((id) => blockById(p, id)!);

  const part = (name: string, type: string) => {
    if (plan.parts.has(name)) throw new Refused(`Two entries of Parts would have the name ${name}. Give a block or a call port another name.`);
    plan.parts.set(name, type);
  };
  if (root) {
    for (const x of portsInOrder(parent).filter((x) => x.call && x.direction === 'out')) {
      part(x.name, `::${namespace}::calls::Call_${x.name}&`);
      plan.headers.add(fileOf(p, parent.id, '/calls.hpp'));
    }
  }
  for (const b of [...childrenOf(p, parent.id)].sort(ids)) {
    const header = fileOf(p, b.id, '.hpp');
    if (isObject(b)) {
      part(b.name, `::${namespaceOf(p, b.id)}::Block&`);
      for (const x of portsInOrder(b).filter((x) => x.call && x.direction === 'in')) {
        part(`${b.name}_${x.name}`, `::${namespaceOf(p, b.id)}::calls::Call_${x.name}&`);
        plan.headers.add(fileOf(p, b.id, '/calls.hpp'));
      }
    } else if (b.kind === 'parent' && planned(p).of(b).parts.size) {
      part(b.name, `::${namespaceOf(p, b.id)}::Block::Parts`);
      plan.takesParts.add(b.name);
    }
    if (b.kind === 'chart' || (b.kind === 'parent' && planned(p).of(b).charts.length)) plan.charts.push(b.name);
    (b.kind === 'code' && !isObject(b) ? plan.sources : plan.headers).add(header);
  }

  const variable = (into: Map<string, Variable>, name: string, v: Variable) => {
    const held = into.get(name);
    if (held && held.of !== v.of) throw new Refused(`It would need two variables with the name ${name}, for two values of one signal. Give a block on the way an out port of its own.`);
    into.set(name, v);
  };

  /** The variable that an out port of a block inside is written to. Its name is the name of the signal. */
  const signal = (port: BlockPort): string => {
    const producer = producerOf(p, port.id);
    const type = producer && typeOfPort(p, producer);
    if (!producer || !type) throw new Refused(`Nothing is known about the signal of the port ${port.name}.`);
    const now = `signals_.${producer.name}`;
    variable(plan.signals, producer.name, { of: valueAt(p, port.id), type, initial: producer.initial, now });
    return now;
  };

  /** What is read at the source, in this step or, after a delay, in the one before. */
  const value = ({ source, delays }: Found, delayed: boolean): string => {
    const count = delays + (delayed ? 1 : 0);
    if (count > 1) throw new Refused('A line goes through two delays in a row. Take one away, or give the block that hands on an out port of its own.');
    const producer = producerOf(p, source.port.id);
    const type = producer && typeOfPort(p, producer);
    if (!producer || !type) throw new Refused(`Nothing is known about the signal of the port ${source.port.name}.`);
    const now = current(source, type);
    if (!count || source.from === 'constant') return now;
    variable(plan.last, producer.name, { of: valueAt(p, source.port.id), type, initial: producer.initial, now });
    return `last_.${producer.name}`;
  };
  const current = (source: Source, type: DataType): string => {
    if (source.from === 'in') return `in.${source.port.name}`;
    if (source.from === 'signal') return signal(source.port);
    return valueText(p, type, source.port.initial);
  };

  /** What a line in this parent brings to a port. */
  const read = (to: BlockPort): string => {
    if (to.from === undefined) return valueText(p, to.type!, to.initial);
    const found = sourceOf(p, parent, to.from);
    if (!found) throw new Refused(`No block makes the value of the port ${to.name}: its line goes round through ports that only hand on.`);
    return value(found, !!to.delayed);
  };

  /** The reference through which a call port of this parent, or of a block inside, is called. */
  const callee = (x: BlockPort): string => {
    let port = portById(p, x.calls ?? '');
    let block = port && blockById(p, blockOfPort(port.id) ?? '');
    if (port && block?.id === parent.id) return root ? `parts_.${port.name}` : `in.${port.name}`;
    const way: string[] = [];
    const seen = new Set<string>();
    while (port && block?.kind === 'parent' && !seen.has(port.id)) {
      seen.add(port.id);
      way.push(block.name);
      port = portById(p, port.calls ?? '');
      block = port && blockById(p, blockOfPort(port.id) ?? '');
    }
    if (!port || !block || block.kind !== 'code') throw new Refused(`The call port ${x.name} has no line to a block that provides the call.`);
    return ['parts_', ...way, `${block.name}_${port.name}`].join('.');
  };

  for (const b of order) {
    const ports = headerPorts(p, b);
    plan.calls.push({
      block: b,
      ins: ports.in.map((x) => (x.call ? callee(x) : read(x))),
      outs: ports.out.map(signal),
    });
    const ratio = ratioOf(p, b.id) ?? 1;
    const start = b.startStep ?? 1;
    if (ratio > 4_294_967_295) throw new Refused(`${b.name} runs too rarely for a counter of 32 bits.`);
    if (ratio > 1) plan.counters.set(b.name, { start: start - 1, ratio });
  }
  for (const x of headerPorts(p, parent).out) plan.outs.push(`  out.${x.name} = ${read(x)};`);

  if (root) {
    for (const x of portsInOrder(parent).filter((x) => x.call && x.direction === 'in' && x.calls !== undefined)) {
      const parameters = byPlace(x.call!.parameters);
      const target = callee(x);
      plan.functions.push({
        result: x.call!.returns ? cppType(p, x.call!.returns, types) : 'void',
        name: x.name,
        parameters: parameters.map((a) => `${a.direction === 'in' ? 'const ' : ''}${cppType(p, a.type, types)}& ${a.name}`).join(', '),
        call: `${x.call!.returns ? 'return ' : ''}${target}.${providerName(p, x)}(${parameters.map((a) => a.name).join(', ')});`,
      });
    }
  }
  return plan;
}

/** The name of the function at the far end of a call line. */
function providerName(p: Project, from: BlockPort): string {
  let port: BlockPort = from;
  const seen = new Set<string>();
  while (port.calls !== undefined && !seen.has(port.id)) {
    seen.add(port.id);
    port = portById(p, port.calls) ?? port;
  }
  return port.name;
}

/** The entries of `Parts` of a parent, by name with their C++ type, in their order. For its test harness. */
export function partsOf(p: Project, parentId: string): [string, string][] {
  const plan = planFor(p, parentId);
  return typeof plan === 'string' ? [] : [...plan.parts];
}

/** The plan of each parent, or why there is none, worked out once. Inner parents come first, as an outer one asks for their parts. */
const planned = once((p: Project) => {
  const done = new Map<string, Plan | string>();
  const of = (block: SoftwareBlock): Plan => {
    const held = done.get(block.id);
    if (held === undefined || typeof held === 'string') throw new Refused(held ?? `It holds ${block.name}, which is not generated.`);
    return held;
  };
  return { done, of };
});

/** Makes the plans of all parents of one program that this block holds, from the inside out. Gives the plan of the block. */
function planFor(p: Project, blockId: string): Plan | string {
  const { done } = planned(p);
  for (const id of programOf(p, blockId).reverse()) {
    const block = blockById(p, id)!;
    if (block.kind !== 'parent' || done.has(id)) continue;
    const name = blockPath(p, id).join('/');
    const inside = childrenOf(p, id).find((c) => c.kind === 'parent' && typeof done.get(c.id) === 'string');
    if (inside) { done.set(id, `Block ${name} is not generated. It holds ${inside.name}, which is not generated.`); continue; }
    try {
      done.set(id, planOf(p, block));
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      done.set(id, `Block ${name} is not generated. ${error.message}`);
    }
  }
  return done.get(blockId)!;
}

/**
 * Why the calling code of a parent cannot be written, though no block has an error: only the generator knows this. Checks
 * asks it for a parent that is not left out. Nothing when the reason is a block inside, which says it itself.
 */
export function glueRefusal(p: Project, parentId: string): string | undefined {
  const plan = planFor(p, parentId);
  const inside = childrenOf(p, parentId).some((c) => c.kind === 'parent' && typeof planned(p).done.get(c.id) === 'string');
  return typeof plan === 'string' && !inside ? plan : undefined;
}

const struct = (name: string, lines: string[]): string[] => [`  struct ${name} {`, ...lines, '  };'];

/** The lines that the block header of a parent has beside its ports. */
function ownParts(p: Project, parent: SoftwareBlock, plan: Plan): OwnParts {
  const children = [...childrenOf(p, parent.id)].sort(ids).filter(isMember);
  const publicLines: string[] = [];
  if (plan.parts.size) publicLines.push(...struct('Parts', [...plan.parts].map(([name, type]) => `    ${type} ${name};`)), '  explicit Block(const Parts& parts);');
  for (const f of plan.functions) publicLines.push('  /** A call from outside. Only between two steps. */', `  ${f.result} ${f.name}(${f.parameters});`);
  if (plan.charts.length) publicLines.push('  /** True once the memory of a chart in here, on any level, held no state of it, until init() is called. Ask it after each step. */', '  bool stateFault() const;');
  const privateLines: string[] = [];
  if (plan.signals.size) privateLines.push(...struct('Signals', byName(plan.signals).map(([name, v]) => member(p, name, v))));
  if (children.length) privateLines.push(...struct('Children', children.map((b) => `    ::${namespaceOf(p, b.id)}::Block ${b.name};`)));
  if (plan.last.size) privateLines.push(...struct('Last', byName(plan.last).map(([name, v]) => member(p, name, v))));
  if (plan.counters.size) privateLines.push(...struct('Counters', byName(plan.counters).map(([name, c]) => `    std::uint32_t ${name} = ${c.start};`)));
  if (plan.parts.size) privateLines.push('  Parts parts_;');
  if (plan.signals.size) privateLines.push('  Signals signals_{};');
  if (children.length) privateLines.push(`  Children children_${plan.takesParts.size ? '' : '{}'};`);
  if (plan.last.size) privateLines.push('  Last last_{};');
  if (plan.counters.size) privateLines.push('  Counters counters_{};');
  const all = [...plan.signals.values(), ...plan.last.values()];
  const standard = [all.some((v) => v.type.length !== undefined) && '<array>', (plan.counters.size || all.some((v) => /^u?int/.test(v.type.base))) && '<cstdint>'];
  return { includes: [...standard.filter((x): x is string => !!x), ...[...plan.headers].sort()], publicLines, privateLines };
}

function codeOf(p: Project, parent: SoftwareBlock, plan: Plan, source: string): string {
  const root = parent.parent === undefined;
  const children = [...childrenOf(p, parent.id)].sort(ids).filter(isMember);

  const built = children.map((b) => (plan.takesParts.has(b.name) ? `::${namespaceOf(p, b.id)}::Block{parts.${b.name}}` : `::${namespaceOf(p, b.id)}::Block{}`));
  const constructor = plan.parts.size
    ? [`Block::Block(const Parts& parts) : parts_(parts)${plan.takesParts.size ? `, children_{${built.join(', ')}}` : ''} {}`]
    : [];

  const init = [
    ...byName(plan.signals).map(([name, v]) => reset(p, `signals_.${name}`, v)),
    ...byName(plan.last).map(([name, v]) => reset(p, `last_.${name}`, v)),
    ...byName(plan.counters).map(([name, c]) => `  counters_.${name} = ${c.start};`),
    ...plan.calls.flatMap(({ block }) => (isObject(block) ? [`  parts_.${block.name}.init();`] : isMember(block) ? [`  children_.${block.name}.init();`] : [])),
  ];

  const step: string[] = [];
  for (const { block, ins, outs } of plan.calls) {
    const to = isObject(block) ? `parts_.${block.name}.step` : isMember(block) ? `children_.${block.name}.step` : `::${namespaceOf(p, block.id)}::Block::step`;
    // A code block takes its port tag too.
    const line = `${to}({${ins.join(', ')}}, {${outs.join(', ')}}${block.kind === 'code' ? ', {}' : ''});`;
    const counter = plan.counters.get(block.name);
    step.push(`  // ${numberOf(p, block)} ${block.name}${counter ? `: every ${counter.ratio} steps, first at step ${counter.start + 1}` : ''}`);
    if (!counter) step.push(`  ${line}`);
    else step.push(`  if (counters_.${block.name} == 0) {`, `    ${line}`, `    counters_.${block.name} = ${counter.ratio};`, '  }', `  --counters_.${block.name};`);
  }
  step.push(...plan.outs);
  // What the next step after the software blocks has to write (#452): the code that joins the bus messages to these structs.
  if (root && parent.ports.some((x) => x.icd?.length)) step.unshift('  // in and out hold ports of the ICD. The code that fills them from the decoded bus messages is not generated.');
  // After what leaves the parent, so that a delayed value that goes out is still that of the step before.
  step.push(...byName(plan.last).map(([name, v]) => `  last_.${name} = ${v.now};`));

  /** What a function does not use, said, so that no compiler warns. A use is `in.`, and not the `::in::` of a block with that name. */
  const unused = (lines: string[], names: string[]) => names.filter((n) => !lines.some((l) => !l.startsWith('  //') && new RegExp(`(?<![.:\\w])${n}\\.`).test(l))).map((n) => `  static_cast<void>(${n});`);

  return renderTemplate(GLUE_TEMPLATE, {
    banner: banner(`The calling code of block ${blockPath(p, parent.id).join('/')}`, source),
    includes: [fileOf(p, parent.id, '.hpp'), ...[...plan.sources].sort()],
    namespace: namespaceOf(p, parent.id),
    constructor,
    // A root may have a call out of the program that no block makes.
    init: [...unused([...init, ...step, ...plan.functions.map((f) => f.call)], plan.parts.size ? ['parts_'] : []), ...init],
    inputs: root ? 'const Inputs& in, Outputs& out' : 'const In& in, const Out& out',
    step: [...unused(step, ['in', 'out']), ...step],
    functions: [
      ...plan.functions.map((f) => ({ head: `${f.result} Block::${f.name}(${f.parameters})`, body: `  ${f.call}` })),
      ...(plan.charts.length ? [{ head: 'bool Block::stateFault() const', body: `  return ${plan.charts.map((name) => `children_.${name}.stateFault()`).join('\n      || ')};` }] : []),
    ],
  });
}

/** `exec.hpp` and `exec.cpp` of a parent block, and the calls.hpp of a root that calls out of the program. */
export function glueOf(p: Project, parentId: string, source: string): { header: string; code: string; calls?: string } | { leftOut: string } {
  const parent = blockById(p, parentId);
  if (!parent) return { leftOut: `There is no block ${parentId}.` };
  if (parent.kind !== 'parent') return { leftOut: `Block ${parent.name} is a ${parent.kind} block, so there is no calling code for it.` };
  // What the block header refuses, for the block itself or one that it holds or calls, is said first.
  const first = headerOf(p, parentId, source);
  if ('leftOut' in first) return first;
  // An error of the checks in the block or in one that it holds: there is no program to write.
  for (const id of programOf(p, parentId)) {
    const fault = errorOf(p, blockById(p, id)!);
    if (fault) return { leftOut: `Block ${blockPath(p, parentId).join('/')} is not generated. ${fault}` };
  }
  const plan = planFor(p, parentId);
  if (typeof plan === 'string') return { leftOut: plan };
  const made = headerOf(p, parentId, source, ownParts(p, parent, plan));
  if ('leftOut' in made) return made;
  return { header: made.text, code: codeOf(p, parent, plan, source), ...(made.calls && { calls: made.calls }) };
}
