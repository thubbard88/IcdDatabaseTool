import type { BlockEnumValue, BlockPort, CallSignature, DataType, Project, SoftwareBlock } from '../../model/types';
import { renderTemplate, type Context } from '../../jinja';
import { once } from '../../once';
import { sha256 } from '../../sha256';
import { blockById, blockOfPort, blockPath, blocksOf, childrenOf, portById, portsInOrder } from '../find';
import { blockNameFault, callNameRefusal, cppNameRefusal, parameterNameFault, STEP_SECONDS, takenRefusal } from '../generatedNames';
import { rateOf, stepTimeOf } from '../order';
import { disagreement, typeOfPort } from '../types';
import { CALLS_TEMPLATE } from './templates/calls';
import { HEADER_TEMPLATE } from './templates/header';
import { banner, byPlace, commentLine, cppType, initialOf, isBasic, literal, typeReport, typeUseFault, type TypeReport } from './types';
import { handsOn, producerOf } from './wiring';

/**
 * The block header of each block (section 6 of docs/design/software-blocks.md): the contract between the diagram and the code
 * of the block. Hand code that does not match it does not compile. Also calls.hpp, with the classes of the call ports.
 *
 * A block that C++ cannot take is left out with a sentence, and so are the blocks that hold it or call it. The errors of the
 * checks (block faults) are not looked at here: whoever writes files asks for them.
 */

/** An in port of a root without a first value. Only an optional one can have one, and hand code sets this one before each step. */
const filledByHand = (x: BlockPort): boolean => x.direction === 'in' && !x.optional && x.initial === undefined;
/** The port whose first value a member of `Inputs` or `Outputs` starts with. Of an out port of a root, that is the port that makes the signal. */
const startOf = (p: Project, x: BlockPort): BlockPort => (x.direction === 'out' ? producerOf(p, x.id) ?? x : x);
const isRootParent = (b: SoftwareBlock): boolean => b.kind === 'parent' && b.parent === undefined;
/** A code block can hand a value on without a member of its own for it. */
const passesOn = (b: SoftwareBlock, x: BlockPort): boolean => b.kind === 'code' && x.direction === 'out' && x.passesOn !== undefined;

/**
 * What the two structs of a block header hold, in their order, which is the order of the braces of whoever calls `step`.
 * `in` has the in ports and the call ports that call. A root parent has no call port in them: its calls are in `Parts`.
 * An out port that only hands on, of a code block or of a parent inside, has no member.
 */
export function headerPorts(p: Project, block: SoftwareBlock): { in: BlockPort[]; out: BlockPort[] } {
  const all = portsInOrder(block).filter((x) => !(x.call && isRootParent(block)));
  const inner = block.kind === 'parent' && block.parent !== undefined;
  return {
    in: all.filter((x) => (x.call ? x.direction === 'out' : x.direction === 'in')),
    out: all.filter((x) => !x.call && x.direction === 'out' && !passesOn(block, x) && !(inner && handsOn(p, block, x))),
  };
}

/** The block and those around it, from the root inwards. Empty where `blockPath` is. */
function wayTo(p: Project, block: SoftwareBlock): SoftwareBlock[] {
  const way: SoftwareBlock[] = [];
  if (!blockPath(p, block.id).length) return way;
  for (let b: SoftwareBlock | undefined = block; b; b = b.parent === undefined ? undefined : blockById(p, b.parent)) way.unshift(b);
  return way;
}

/** By parent: how many blocks inside it have each name, without regard to case. */
const namesUnder = once((_: Project) => new Map<string | undefined, Map<string, number>>());
function twins(p: Project, block: SoftwareBlock): boolean {
  const all = namesUnder(p);
  let names = all.get(block.parent);
  if (!names) {
    all.set(block.parent, (names = new Map()));
    for (const b of childrenOf(p, block.parent)) names.set(b.name.toLowerCase(), (names.get(b.name.toLowerCase()) ?? 0) + 1);
  }
  return names.get(block.name.toLowerCase())! > 1;
}

const signatureTypes = (call: CallSignature): (DataType | undefined)[] => [...call.parameters.map((a) => a.type), ...(call.returns ? [call.returns] : [])];

/** Why C++ cannot take this block by itself, whatever it calls or holds. */
function localFault(p: Project, block: SoftwareBlock, types: TypeReport): string | undefined {
  const way = wayTo(p, block);
  if (!way.length) return 'It is in a block that is gone, or inside itself.';
  for (const b of way) {
    const of = b === block ? 'Its name' : `The name of the block ${b.name} around it`;
    const why = blockNameFault(b.name);
    if (why) return `${of} cannot be used in C++: ${why}.`;
    if (twins(p, b)) return `${of} is the name of a block beside it too, without regard to case.`;
  }
  const names = new Set<string>();
  const root = isRootParent(block);
  for (const x of portsInOrder(block)) {
    const why = cppNameRefusal(x.name) ?? (x.call && callNameRefusal(x.name));
    if (why) return `Port ${x.name} cannot be used as a name in C++: ${why}.`;
    if (names.size === names.add(x.name).size) return `It has two ports with the name ${x.name}.`;
    const taken = takenRefusal(block, x.name, x);
    if (taken) return taken;
    if (x.call) {
      if (block.kind === 'chart' || block.kind === 'logic') return `It is drawn, so it cannot have the call port ${x.name}.`;
      if (x.direction === 'in' && block.kind === 'code' && block.source?.form !== 'class') return `Only a class block can provide a call, such as ${x.name}.`;
      const parameters = new Set<string>();
      for (const a of x.call.parameters) {
        const bad = parameterNameFault(block, x, a.name);
        if (bad) return `Parameter ${a.name} of ${x.name} cannot be used as a name in C++: ${bad}.`;
        if (parameters.size === parameters.add(a.name).size) return `${x.name} has two parameters with the name ${a.name}.`;
      }
      for (const type of signatureTypes(x.call)) {
        const bad = typeUseFault(type, types);
        if (bad) return `The call port ${x.name} ${bad}.`;
      }
    }
    if (x.call) continue;
    if (passesOn(block, x)) {
      if (!block.ports.some((o) => o.id === x.passesOn && o.direction === 'in' && !o.call)) return `Port ${x.name} passes on a port that is gone.`;
      continue;
    }
    const bad = typeUseFault(x.type, types);
    if (bad) return `Port ${x.name} ${bad}.`;
    if (root) {
      const start = startOf(p, x);
      const initial = initialOf(p, x.type!, start.initial, types);
      if ('why' in initial && !filledByHand(start)) return `Port ${x.name} ${initial.why}.`;
    }
  }
  return undefined;
}

/** Why the block header of this block cannot be written, whatever it calls or holds. Checks asks it, as most of this is in no rule for blocks. */
export const headerRefusal = (p: Project, block: SoftwareBlock): string | undefined => localFault(p, block, typeReport(p));

/** Where the line of a call port ends: the block and port that provide the call. A root port without a line ends at the root. */
export function providerOf(p: Project, portId: string): { block: SoftwareBlock; port: BlockPort } | { why: string } {
  let port = portById(p, portId);
  const name = port?.name ?? portId;
  const seen = new Set<string>();
  while (port?.calls !== undefined) {
    if (seen.has(port.id)) return { why: `The line of the call port ${name} goes round in a circle.` };
    seen.add(port.id);
    const differs = disagreement(p, port.id);
    if (differs) return { why: differs };
    port = portById(p, port.calls);
  }
  const block = port && blockById(p, blockOfPort(port.id) ?? '');
  if (!port?.call || !block) return { why: `The line of the call port ${name} ends at no call port.` };
  if (port.direction === 'in' && block.kind === 'code') return { block, port };
  if (port.direction === 'out' && block.parent === undefined) return { block, port };
  return { why: `The call port ${name} has no line to a block that provides the call.` };
}

/**
 * By block ID: why a block is left out. A reason reaches the blocks that hold it and those that call it. `also` gives what
 * else keeps a block from being generated, such as an error of the checks.
 */
export function leftOutOf(p: Project, also?: (block: SoftwareBlock) => string | undefined): Map<string, string> {
  const types = typeReport(p);
  const out = new Map<string, string>();
  /** By block ID: who cannot be generated without it, and why. */
  const needs = new Map<string, { id: string; why: string }[]>();
  const need = (of: string, id: string, why: string) => { const held = needs.get(of); if (held) held.push({ id, why }); else needs.set(of, [{ id, why }]); };
  const title = (b: SoftwareBlock) => blockPath(p, b.id).join('/') || b.name;
  const leave = (b: SoftwareBlock, why: string) => { if (!out.has(b.id)) out.set(b.id, `Block ${title(b)} is not generated. ${why}`); };
  // By ID, so that of two reasons the same one is given for any order of the list.
  for (const block of [...blocksOf(p)].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const local = localFault(p, block, types) ?? also?.(block);
    if (local) leave(block, local);
    if (block.parent !== undefined) need(block.id, block.parent, `It holds ${block.name}, which is not generated.`);
    for (const x of headerPorts(p, block).in.filter((x) => x.call)) {
      const to = providerOf(p, x.id);
      if ('why' in to) leave(block, to.why);
      else if (to.block.id !== block.id) need(to.block.id, block.id, `It calls ${to.block.name}, which is not generated.`);
    }
  }
  const left = [...out.keys()];
  while (left.length) {
    for (const { id, why } of needs.get(left.pop()!) ?? []) {
      const block = blockById(p, id);
      if (!block || out.has(id)) continue;
      leave(block, why);
      left.push(id);
    }
  }
  return out;
}
const faults = once((p: Project) => leftOutOf(p));

const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
/** The values of an enumeration by number, each number as it is usually written. One that is no number, which only damaged data has, stays as it is. */
function byNumber(values: readonly BlockEnumValue[]): [string, string][] {
  const number = (v: BlockEnumValue): bigint => (/^-?\d+$/.test(v.number) ? BigInt(v.number) : 0n);
  const order = (a: BlockEnumValue, b: BlockEnumValue): number => (number(a) < number(b) ? -1 : number(a) > number(b) ? 1 : byName(a, b));
  return [...values].sort(order).map((v) => [v.name, /^-?\d+$/.test(v.number) ? String(number(v)) : v.number]);
}

/**
 * The text whose SHA-256 gives the port tag. IT NEVER CHANGES once a version with blocks is published: another text would give
 * another tag, and break the hand code of every block at once. test/expected/blocks/port-tags.txt holds it.
 *
 * It holds the ports of `In` and then those of `Out`, each in their order, then by name the ports that are in neither, and then
 * every type that they use, by name. Names and no IDs, so that the same block in another project has the same tag. What changes
 * nothing for hand code is not in it: where an out port stands among the in ports, and in which order the values of an
 * enumeration or the members of an existing struct are shown.
 */
export function portText(p: Project, block: SoftwareBlock): string {
  const types = typeReport(p);
  const used = new Set<string>();
  const left: DataType[] = [];
  const ref = (type: DataType | undefined) => {
    if (!type) return null;
    if (!isBasic(type.base)) left.push(type);
    const held = types.byId.get(type.base);
    return [isBasic(type.base) ? type.base : `type:${held?.name ?? ''}`, type.length ?? null, type.unit?.trim() ?? ''];
  };
  const inside = headerPorts(p, block);
  const held = [...inside.in, ...inside.out];
  const ports = [...held, ...block.ports.filter((x) => !held.includes(x)).sort(byName)].map((x) => [
    x.direction,
    x.name,
    x.call ? null : ref(typeOfPort(p, x)),
    x.call ? [byPlace(x.call.parameters).map((a) => [a.direction, a.name, ref(a.type)]), ref(x.call.returns)] : null,
    x.optional === true,
    passesOn(block, x) ? (portById(p, x.passesOn!)?.name ?? '') : null,
  ]);
  const described: unknown[][] = [];
  while (left.length) {
    const t = types.byId.get(left.pop()!.base);
    if (!t || used.has(t.id)) continue;
    used.add(t.id);
    const cppName = t.cppName ?? '';
    if (t.kind === 'struct') described.push(['struct', t.name, cppName, (cppName ? [...(t.members ?? [])].sort(byName) : byPlace(t.members ?? [])).map((m) => [m.name, ref(m.type)])]);
    else if (t.kind === 'enum') described.push(['enum', t.name, t.base, cppName, byNumber(t.values ?? [])]);
    else described.push(['opaque', t.name, cppName]);
  }
  described.sort((a, b) => byName({ name: String(a[1]) }, { name: String(b[1]) }));
  return JSON.stringify(['icd-ports-1', ports, described]);
}

/** Ports_1a2b3c4d: hand code names it, so that it does not compile after a port has changed. */
export const portTag = (p: Project, block: SoftwareBlock): string => `Ports_${sha256(portText(p, block)).slice(0, 8)}`;

const namespaceOf = (p: Project, id: string): string => ['icd_blocks', ...blockPath(p, id)].join('::');
const callsFile = (p: Project, id: string): string => ['icd_blocks', ...blockPath(p, id), 'calls.hpp'].join('/');

/** The signals and discretes of the ICD that a port of a root block is, in words with their IDs. */
function icdText(p: Project, port: BlockPort): string[] {
  const signals = (id: string) => p.signals.find((s) => s.id === id)?.name;
  const discretes = (id: string) => p.discreteLinks.flatMap((l) => l.discretes).find((d) => d.id === id)?.name;
  return [...(port.icd ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1)).map((x) => {
    const [what, id, name] = x.signal !== undefined ? ['signal', x.signal, signals(x.signal)] : ['discrete', x.discrete ?? '', discretes(x.discrete ?? '')];
    const lru = x.lru === undefined ? '' : ` of ${p.devices.find((d) => d.uid === x.lru)?.id ?? 'an LRU that is gone'}`;
    return `${what} ${name ?? 'that is gone'} (${id}${x.message ? `, ${x.message}` : ''})${lru}`;
  });
}

const noteOf = (p: Project, block: SoftwareBlock, port: BlockPort): string => {
  const words = [port.type?.unit?.trim(), ...(block.parent === undefined ? icdText(p, port) : [])].filter(Boolean);
  return words.length ? `  // ${commentLine(words.join('; '))}` : '';
};

const includesFor = (types: (DataType | undefined)[]): string[] => [
  types.some((t) => t?.length !== undefined) ? '<array>' : '',
  types.some((t) => /^u?int/.test(t?.base ?? '')) ? '<cstdint>' : '',
].filter(Boolean);

/** What #434, #446 and #449 put into the header of a block that has memory or parts: lines of the private and the public part of the class. */
export interface OwnParts { includes?: string[]; publicLines?: string[]; privateLines?: string[] }

/**
 * The step time of a code block, for hand code that counts time. Nothing without a rate, so that code that asks for it does not
 * compile. It is not in the port tag: a changed rate changes the number, and no hand code has to be changed for it.
 */
function stepLines(p: Project, block: SoftwareBlock): string[] {
  const step = literal('double', String(stepTimeOf(p, block.id)));
  return step === undefined ? [] : [
    `/** Seconds from one step of this block to the next. In the diagram it runs at ${rateOf(p, block.id)} Hz. */`,
    `static constexpr double ${STEP_SECONDS} = ${step};`,
  ].map((line) => `  ${line}`);
}

/** What the template of a block header is given. No name of a person, no path and no time is in it. */
export function headerContext(p: Project, blockId: string, source: string, own: OwnParts = {}): { context: Context } | { leftOut: string } {
  const block = blockById(p, blockId);
  if (!block) return { leftOut: `There is no block ${blockId}.` };
  const why = faults(p).get(blockId);
  if (why) return { leftOut: why };
  const types = typeReport(p);
  const root = isRootParent(block);
  const ports = headerPorts(p, block);
  const callIncludes = new Set<string>();
  const member = (x: BlockPort, side: 'in' | 'out'): string => {
    if (x.call) {
      const to = providerOf(p, x.id) as { block: SoftwareBlock; port: BlockPort };
      callIncludes.add(`"${callsFile(p, to.block.id)}"`);
      return `::${namespaceOf(p, to.block.id)}::calls::Call_${to.port.name}& ${x.name};${noteOf(p, block, x)}`;
    }
    const type = cppType(p, x.type!, types);
    if (root) {
      const initial = initialOf(p, x.type!, startOf(p, x).initial, types);
      return `${type} ${x.name}${!('text' in initial) || initial.text === undefined ? '{}' : ` = ${initial.text}`};${noteOf(p, block, x)}`;
    }
    return `${side === 'in' ? 'const ' : ''}${type}& ${x.name};${noteOf(p, block, x)}`;
  };
  const inMembers = ports.in.map((x) => member(x, 'in'));
  // Hand code derives from the classes of the calls that it provides, so its block header brings them.
  if (block.kind === 'code' && portsInOrder(block).some((x) => x.call && x.direction === 'in')) callIncludes.add(`"${callsFile(p, block.id)}"`);
  const outMembers = ports.out.map((x) => member(x, 'out'));
  const requirements = (what: string, list: SoftwareBlock['lowLevel']) =>
    [...(list ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => `${what} ${r.id}${r.title ? `: ${r.title}` : ''}`);
  const comments = [
    ...(block.description?.split('\n') ?? []),
    ...requirements('Low-level requirement', block.lowLevel),
    ...requirements('High-level requirement', block.highLevel),
  ].map((line) => commentLine(`// ${line}`));
  const path = blockPath(p, blockId);
  const hand = block.kind === 'code';
  const standard = includesFor([...ports.in, ...ports.out].map((x) => x.type));
  return {
    context: {
      banner: banner(`Block ${path.join('/')}`, source),
      standard: [...new Set([...standard, ...(own.includes ?? []).filter((x) => x.startsWith('<'))])].sort(),
      includes: [...new Set(['"icd_blocks/types.hpp"', ...[...callIncludes].sort(), ...(own.includes ?? []).filter((x) => !x.startsWith('<'))])],
      namespace: namespaceOf(p, blockId),
      comments,
      isFunction: hand && block.source?.form !== 'class',
      isClass: hand && block.source?.form === 'class',
      isDrawn: !hand && !root,
      isRoot: root,
      tag: hand ? portTag(p, block) : '',
      inMembers,
      outMembers,
      stepLines: hand ? stepLines(p, block) : [],
      publicLines: own.publicLines ?? [],
      privateLines: own.privateLines ?? [],
    },
  };
}

/** calls.hpp: one class for each call that this block provides, or that a root block makes out of the program. '' without one. */
function callsHeader(p: Project, block: SoftwareBlock, source: string): string {
  const types = typeReport(p);
  const ports = portsInOrder(block).filter((x) => x.call && (x.direction === 'in' ? block.kind === 'code' : block.parent === undefined));
  if (!ports.length) return '';
  const path = blockPath(p, block.id);
  const all = ports.flatMap((x) => signatureTypes(x.call!));
  return renderTemplate(CALLS_TEMPLATE, {
    banner: banner(`The call ports of block ${path.join('/')}`, source),
    standard: includesFor(all),
    namespace: namespaceOf(p, block.id),
    calls: ports.map((x) => ({
      name: x.name,
      result: x.call!.returns ? cppType(p, x.call!.returns, types) : 'void',
      parameters: byPlace(x.call!.parameters).map((a) => `${a.direction === 'in' ? 'const ' : ''}${cppType(p, a.type, types)}& ${a.name}`).join(', '),
    })),
  });
}

/** The block header of a block, and its calls.hpp when it has one. */
export function headerOf(p: Project, blockId: string, source: string, own?: OwnParts): { text: string; calls?: string } | { leftOut: string } {
  const made = headerContext(p, blockId, source, own);
  if ('leftOut' in made) return made;
  const calls = callsHeader(p, blockById(p, blockId)!, source);
  return { text: renderTemplate(HEADER_TEMPLATE, made.context), ...(calls && { calls }) };
}
