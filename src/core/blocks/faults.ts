import type { BlockPort, BlockType, DataType, Project, SoftwareBlock } from '../model/types';
import { once } from '../once';
import { list } from '../routing';
import { callRefusal, cppNameRefusal, ownNameRefusal, portNameRefusal, sourceRefusal, typeFault, typeRefusal, valueRefusal } from './edit';
import { blockById, blockOfPort, blocksOf, childrenOf, linesOf, portById, rootOf } from './find';
import type { BaseType, IntegerType } from './logic/basics';
import { unwritten, written } from './logic/values';
import { delaysBefore, handedRound, nameOf } from './names';
import { loops, rateCrossings, rateOf, ratesDiffer, ratioOf, resolvedOrder } from './order';
import { disagreement, holdsItself, typeById, typeOfPort, typeText, valueTypeOf } from './types';

/**
 * What is wrong in the software model (sections 3 and 5 of docs/design/software-blocks.md), but for charts, logic, calls,
 * signals and requirements, which have rules of their own. Checks shows it, and the generator asks `blockFaults`.
 *
 * One cause gives one fault: what follows from a fault is not said again. After a Git merge a project can hold anything,
 * so nothing here hangs or throws on that.
 */

export type BlockRule =
  | 'block-port-line' | 'block-port-unread' | 'block-line-type' | 'block-line-place' | 'block-parent' | 'block-loop' | 'block-rate'
  | 'block-order' | 'block-source' | 'block-empty' | 'block-kind' | 'block-name' | 'block-type';

export interface BlockFault {
  rule: BlockRule;
  level: 'Error' | 'Warning';
  /** Permanent IDs, joined. Unique within the rule. */
  about: string;
  /** What is named as the subject: "nav_filter.pitch". */
  item: string;
  text: string;
  /** The block, port or line to open. Absent where there is none, as for a type that nothing uses. */
  at?: string;
  /** The blocks that it keeps from being generated. */
  blocks: string[];
}

const GONE_BLOCK = 'a block that is gone';
const GONE_PORT = 'a port that is gone';

/** A few of them, so that a sentence stays short. */
const few = (names: string[]): string => list(names.length > 5 ? [...names.slice(0, 5), `${names.length - 5} more`] : names);
const grouped = <T>(all: readonly T[], key: (x: T) => string): [string, T[]][] => {
  const out = new Map<string, T[]>();
  for (const x of all) {
    const k = key(x);
    const held = out.get(k);
    if (held) held.push(x); else out.set(k, [x]);
  }
  return [...out];
};

function find(p: Project): BlockFault[] {
  const out: BlockFault[] = [];
  const say = (rule: BlockRule, about: string, item: string, text: string, at: string | undefined, blocks: string[], level: 'Error' | 'Warning' = 'Error') => {
    const fault: BlockFault = { rule, level, about, item, text, at, blocks };
    out.push(fault);
    return fault;
  };
  // Of two with one ID, which only damaged data has, the first counts.
  const blocks = blocksOf(p).filter((b) => blockById(p, b.id) === b);
  const types = (p.blockTypes ?? []).filter((t) => typeById(p, t.id) === t);
  const owner = (portId: string) => blockById(p, blockOfPort(portId) ?? '');
  const blockName = (id: string) => blockById(p, id)?.name ?? GONE_BLOCK;
  const dotted = (b: SoftwareBlock, port: BlockPort) => `${b.name}.${port.name}`;
  const end = (portId: string) => { const [b, port] = [owner(portId), portById(p, portId)]; return b && port ? dotted(b, port) : GONE_PORT; };
  const lineText = (from: string, to: string) => `The line from ${end(from)} to ${end(to)}`;

  /* ---------- Where blocks are ---------- */

  /** Blocks whose place among the others is broken. What their ports lack is not said as well. */
  const lost = new Set<string>();
  const walked = new Set<string>();
  for (const b of blocks) {
    const way: string[] = [];
    const here = new Set<string>();
    let at: SoftwareBlock | undefined = b;
    while (at && !walked.has(at.id) && !here.has(at.id)) {
      here.add(at.id);
      way.push(at.id);
      if (at.parent === undefined) break;
      const outer: SoftwareBlock | undefined = blockById(p, at.parent);
      if (!outer) {
        lost.add(at.id);
        say('block-parent', at.id, at.name, `The block around ${at.name} is gone. Move ${at.name} into another block, or remove it.`, at.id, [at.id]);
      }
      at = outer;
    }
    if (at && here.has(at.id) && at.parent !== undefined) {
      const circle = way.slice(way.indexOf(at.id)).sort();
      circle.forEach((id) => lost.add(id));
      say('block-parent', circle.join('/'), blockName(circle[0]), `${circle.length === 1 ? 'Block' : 'The blocks'} ${few(circle.map(blockName))} ${circle.length === 1 ? 'is inside itself' : 'are inside each other'}. Move one of them to where it belongs.`, circle[0], circle);
    }
    way.forEach((id) => walked.add(id));
  }

  /* ---------- Kinds and empty blocks ---------- */

  for (const b of blocks) {
    const holds: string[] = [];
    if ((b.chart?.states.length || b.chart?.transitions.length) && b.kind !== 'chart') holds.push('a chart');
    if (b.logic?.elements.length && b.kind !== 'logic') holds.push('a logic diagram');
    if (b.source && b.kind !== 'code') holds.push('a source');
    if (childrenOf(p, b.id).length && b.kind !== 'parent') holds.push('blocks inside');
    if (b.ports.some((x) => x.passesOn !== undefined && (b.kind !== 'code' || x.direction !== 'out'))) holds.push('a port that passes a value on');
    if (holds.length) say('block-kind', b.id, b.name, `Block ${b.name} is a ${b.kind} block, but has ${list(holds)}. Remove ${holds.length === 1 ? 'it' : 'them'}, or move it to a block of the right kind.`, b.id, [b.id]);
    else if (b.kind === 'parent' && !childrenOf(p, b.id).length) say('block-empty', b.id, b.name, `Parent block ${b.name} has no blocks inside. Add one, or remove ${b.name}.`, b.id, [b.id], 'Warning');
    else if (b.kind === 'chart' && !b.chart?.states.length) say('block-empty', b.id, b.name, `Chart block ${b.name} has no states. Draw its chart.`, b.id, [b.id], 'Warning');
    else if (b.kind === 'logic' && !b.logic?.elements.length && !b.ports.some((x) => x.direction === 'out' && x.from !== undefined)) say('block-empty', b.id, b.name, `Logic block ${b.name} has no elements. Draw its logic diagram.`, b.id, [b.id], 'Warning');
    if (b.kind === 'code') {
      const missing = [...(b.source?.path ? [] : ['source path']), ...(b.source?.form === 'class' && !b.source.symbol ? ['class name'] : [])];
      if (missing.length) say('block-source', b.id, b.name, `Code block ${b.name} has no ${missing.join(' and no ')}. Set ${missing.length === 1 ? 'it' : 'them'} in the source of the block.`, b.id, [b.id], 'Warning');
      const why = b.source && sourceRefusal(b.source);
      if (why) say('block-source', `${b.id}/wrong`, b.name, `Code block ${b.name}: ${why}`, b.id, [b.id], 'Warning');
    }
  }

  /* ---------- Types ---------- */

  /** The blocks that use each type, also through the members of a struct. */
  const usedBy = new Map<string, Set<string>>();
  /** The first port that uses each, to open. */
  const firstUse = new Map<string, string>();
  const use = (typeId: string, blockId: string, portId: string) => {
    const left = [typeId];
    while (left.length) {
      const id = left.pop()!;
      let users = usedBy.get(id);
      if (!users) usedBy.set(id, (users = new Set()));
      if (users.has(blockId)) continue;
      users.add(blockId);
      if (!firstUse.has(id)) firstUse.set(id, portId);
      for (const m of typeById(p, id)?.members ?? []) left.push(m.type.base);
    }
  };
  for (const b of blocks) for (const x of b.ports) for (const t of [x.type, x.call?.returns, ...(x.call?.parameters.map((a) => a.type) ?? [])]) if (t && typeById(p, t.base)) use(t.base, b.id, x.id);
  const typeFinding = (about: string, t: BlockType, text: string) => say('block-type', about, t.name, text, firstUse.get(t.id), [...(usedBy.get(t.id) ?? [])]);

  const isKnown = (t: DataType) => !!valueTypeOf(p, t) || !!typeById(p, t.base);
  /** Types of which a first value cannot be judged. */
  const broken = new Set<string>();

  const twins = new Map(grouped(types, (t) => t.name.toLowerCase()).filter(([, all]) => all.length > 1));
  for (const all of twins.values()) {
    say('block-type', all.map((t) => t.id).join('/'), all[0].name, `${all.length} types have the name ${list([...new Set(all.map((t) => t.name))])}. Names that differ only in upper and lower case count as one. Give each its own name.`,
      all.map((t) => firstUse.get(t.id)).find((x) => x !== undefined), all.flatMap((t) => [...(usedBy.get(t.id) ?? [])]));
  }
  const circular = types.filter((t) => holdsItself(p, t.id));
  if (circular.length) {
    circular.forEach((t) => broken.add(t.id));
    say('block-type', circular.map((t) => t.id).join('/'), circular[0].name, `${circular.length === 1 ? 'Type' : 'The types'} ${few(circular.map((t) => t.name))} ${circular.length === 1 ? 'holds itself' : 'hold themselves'} through the members. Choose another type for one of the members.`,
      circular.map((t) => firstUse.get(t.id)).find((x) => x !== undefined), circular.flatMap((t) => [...(usedBy.get(t.id) ?? [])]));
  }
  for (const t of types) {
    if (broken.has(t.id)) continue;
    const gone = (t.members ?? []).filter((m) => !isKnown(m.type));
    if (gone.length) {
      broken.add(t.id);
      typeFinding(t.id, t, `Type ${t.name}: ${gone.length === 1 ? 'member' : 'members'} ${few(gone.map((m) => m.name))} ${gone.length === 1 ? 'has' : 'have'} a type that is gone. Choose another type.`);
      continue;
    }
    // Its twin is said above, and must not hide what else is wrong.
    const others = twins.get(t.name.toLowerCase());
    const why = typeFault(others ? { ...p, blockTypes: p.blockTypes!.filter((x) => x === t || !others.includes(x)) } : p, t, t.id);
    if (why) { broken.add(t.id); typeFinding(t.id, t, `Type ${t.name}: ${why}`); }
  }

  /** What the evaluators of logic call this type. Undefined for a struct, an opaque type and a broken enumeration. */
  const heldAs = (type: DataType): BaseType | undefined => {
    const basic = valueTypeOf(p, type);
    if (basic) return basic;
    const t = typeById(p, type.base);
    const below = t?.kind === 'enum' ? valueTypeOf(p, { base: t.base ?? '' }) : undefined;
    return t && below && below !== 'boolean' && below !== 'float32' && below !== 'float64' ? { id: t.id, name: t.name, base: below as IntegerType, values: t.values ?? [] } : undefined;
  };
  /** Why a first value does not fit, or why there has to be one. */
  const firstFault = (type: DataType, initial: string | undefined): string | undefined => {
    if (broken.has(type.base)) return undefined;
    const held = heldAs(type);
    if (!held) {
      return initial !== undefined && typeById(p, type.base)?.kind !== 'enum' ? `${typeText(p, type)} cannot have a first value on a port or member. Take it away.` : undefined;
    }
    if (initial === undefined) return unwritten(held) === undefined ? `${typeText(p, type)} has no value with the number 0. Choose the first value.` : undefined;
    return written(held, initial) === undefined ? `The first value does not fit ${typeText(p, type)}. Choose another one.` : undefined;
  };
  for (const t of types) {
    if (t.kind !== 'struct' || broken.has(t.id) || t.header || t.cppName) continue;
    for (const m of t.members ?? []) {
      const why = firstFault(m.type, m.initial);
      if (why) typeFinding(m.id, t, `Member ${t.name}.${m.name}: ${why}`);
    }
  }

  /** Ports whose type is said here to be missing or wrong. Their lines are not compared. */
  const untyped = new Set<string>();
  for (const b of blocks) {
    for (const x of b.ports) {
      const name = dotted(b, x);
      if (x.call) {
        const all = [...x.call.parameters.map((a) => ({ what: `Parameter ${a.name}`, type: a.type })), ...(x.call.returns ? [{ what: 'The result', type: x.call.returns }] : [])];
        const wrong = all.flatMap(({ what, type }) => {
          const why = isKnown(type) ? typeRefusal(p, type) : 'It has a type that is gone. Choose another one.';
          return why ? [`${what}: ${why}`] : [];
        });
        if (wrong.length) { untyped.add(x.id); say('block-type', x.id, name, `Call port ${name}. ${wrong.join(' ')}`, x.id, [b.id]); }
        continue;
      }
      // One that passes a value on has the type of its in port, where it is said.
      if (x.passesOn !== undefined && b.kind === 'code' && x.direction === 'out') {
        const source = b.ports.find((y) => y.id === x.passesOn && y.direction === 'in' && !y.call);
        if (!source) { untyped.add(x.id); say('block-line-place', `${x.id}/passes`, name, `Port ${name} passes on ${portById(p, x.passesOn) ? `${end(x.passesOn)}, which is no in port of ${b.name} with a value` : 'a port that is gone'}. Choose another in port, or take "passes on" away.`, x.id, [b.id]); }
        continue;
      }
      const why = !x.type ? 'has no type yet. Set its type.' : !isKnown(x.type) ? 'has a type that is gone. Choose another one.' : undefined;
      const wrong = why ? undefined : typeRefusal(p, x.type!);
      if (why || wrong) { untyped.add(x.id); say('block-type', x.id, name, why ? `Port ${name} ${why}` : `Port ${name}: ${wrong}`, x.id, [b.id]); continue; }
      const used = x.initial !== undefined || (x.direction === 'out' ? b.kind !== 'parent' : !!x.optional && x.from === undefined);
      const first = used ? firstFault(x.type!, x.initial) : undefined;
      if (first) say('block-type', x.id, name, `Port ${name}: ${first}`, x.id, [b.id]);
    }
  }
  const typed = (port: BlockPort): boolean => {
    if (port.call) return !untyped.has(port.id);
    const b = owner(port.id)!;
    const source = port.passesOn !== undefined && b.kind === 'code' ? b.ports.find((x) => x.id === port.passesOn) : port;
    const type = typeOfPort(p, port);
    return !!source && !untyped.has(source.id) && !untyped.has(port.id) && !!type && isKnown(type);
  };

  /* ---------- Lines ---------- */

  const compare = (lineId: string, from: BlockPort, to: BlockPort, within: string) => {
    if (!typed(from) || !typed(to)) return;
    const why = disagreement(p, lineId);
    if (why) say('block-line-type', lineId, end(lineId), `${why} Make both ends the same.`, lineId, [within]);
  };
  /** Lines that are said here to be impossible. Nothing more is said of them. */
  const impossible = new Set<string>();
  const read = new Set<string>();
  for (const b of blocks) {
    const inside = childrenOf(p, b.id).length > 0;
    for (const x of b.ports) {
      if (x.from !== undefined && !x.call && x.calls === undefined) read.add(x.from);
      // What an out port of a parent gives lies inside it, and so does who answers its call. All else lies in the block around it.
      const within = b.kind === 'parent' && (x.direction === 'out') !== (x.calls !== undefined) ? b.id : b.parent ?? b.id;
      if (x.calls !== undefined) {
        const to = portById(p, x.calls);
        const why = to ? callRefusal(x, b, to, owner(x.calls)!) : 'The port that it calls is gone.';
        if (why) say('block-line-place', x.id, dotted(b, x), `The call from ${end(x.id)} to ${end(x.calls)} is not possible. ${why} Remove the call line and draw another.`, x.id, [within]);
        else compare(x.id, x, to!, within);
        continue;
      }
      if (x.call) continue;
      // The lines to the out ports of a logic block are part of its logic diagram.
      if (b.kind === 'logic' && x.direction === 'out') {
        if (x.delayed || x.rateChange) say('block-line-place', x.id, dotted(b, x), `Out port ${dotted(b, x)} of a logic block is marked as ${x.delayed ? 'delayed' : 'a rate change'}, which has no meaning there. Remove the line to it and draw it again${x.delayed ? '. For a delay, use the element in the logic diagram' : ''}.`, x.id, [b.id]);
        continue;
      }
      if (x.from !== undefined) {
        const source = portById(p, x.from);
        const why = !source ? 'It comes from something that is gone.' : x.direction === 'out' && x.delayed ? 'Only an in port can have a delay.' : valueRefusal(source, owner(x.from)!, x, b);
        if (why) impossible.add(x.id);
        // The logic diagram is of another kind of block, which is said of the block.
        if (!source && b.kind !== 'logic' && b.logic?.elements.some((e) => e.id === x.from)) continue;
        // The lines of a block in the wrong place, or whose parent is gone, follow from that.
        if (why && (lost.has(b.id) || (source && lost.has(owner(x.from)!.id)))) continue;
        if (why) say('block-line-place', x.id, dotted(b, x), `${lineText(x.from, x.id)} is not possible. ${why} Remove the line and draw another.`, x.id, [within]);
        else compare(x.id, source!, x, within);
      } else if (!lost.has(b.id)) {
        if (x.direction === 'in' && b.parent !== undefined && !x.optional) say('block-port-line', x.id, dotted(b, x), `In port ${dotted(b, x)} has no line. Draw a line to it, or mark it optional.`, x.id, [b.parent]);
        // An empty parent is said already.
        if (x.direction === 'out' && b.kind === 'parent' && inside) say('block-port-line', x.id, dotted(b, x), `Out port ${dotted(b, x)} gets nothing. Draw a line to it from a block inside ${b.name}.`, x.id, [b.id]);
      }
    }
  }
  for (const b of blocks) {
    if (b.parent === undefined || lost.has(b.id) || !blockById(p, b.parent)) continue;
    for (const x of b.ports) {
      if (x.direction !== 'out' || x.call || x.calls !== undefined || read.has(x.id)) continue;
      say('block-port-unread', x.id, dotted(b, x), `Nothing reads the out port ${dotted(b, x)}. Draw a line from it, or remove the port.`, x.id, [b.id], 'Warning');
    }
  }

  /* ---------- Names ---------- */

  for (const [parent, all] of grouped(blocks, (b) => b.parent ?? '')) {
    for (const [, same] of grouped(all, (b) => b.name.toLowerCase())) {
      if (same.length > 1) {
        const ids = same.map((b) => b.id).sort();
        say('block-name', ids.join('/'), same[0].name, `${same.length} blocks ${parent ? `in ${blockName(parent)}` : 'at the top'} have the name ${list([...new Set(same.map((b) => b.name))].sort())}. Names that differ only in upper and lower case count as one. Give each its own name.`, ids[1], ids);
      }
      const why = ownNameRefusal(same[0].name);
      if (why) for (const b of same) say('block-name', b.id, b.name, `Block ${b.name}: ${why}`, b.id, [b.id]);
    }
  }
  for (const b of blocks) {
    for (const [name, same] of grouped(b.ports, (x) => x.name)) {
      if (same.length > 1) say('block-name', same.map((x) => x.id).sort().join('/'), `${b.name}.${name}`, `Block ${b.name} has ${same.length} ports with the name ${name}. Give each its own name.`, same[1].id, [b.id]);
      // The twin is said above.
      const why = portNameRefusal({ ...b, ports: [] }, name, same.some((x) => !!x.call));
      if (why) say('block-name', same[0].id, `${b.name}.${name}`, `Port ${b.name}.${name}: ${why}`, same[0].id, [b.id]);
    }
    for (const x of b.ports) {
      const names = grouped(x.call?.parameters ?? [], (a) => a.name);
      const wrong = names.flatMap(([name, same]) => {
        const why = cppNameRefusal(name);
        return [...(same.length > 1 ? [`Two parameters have the name ${name}.`] : []), ...(why ? [why] : [])];
      });
      if (wrong.length) say('block-name', `${x.id}/parameters`, dotted(b, x), `Call port ${dotted(b, x)}. ${wrong.join(' ')} Give the parameter another name.`, x.id, [b.id]);
    }
  }

  /* ---------- Each block: its order and rate ---------- */

  const badOrder = (b: SoftwareBlock) => !(Number.isSafeInteger(b.order) && b.order! >= 1);
  for (const b of blocks) {
    if (b.order === undefined) continue;
    if (b.parent === undefined) say('block-order', `${b.id}/value`, b.name, `Block ${b.name} is a root block, so it has no set order. Take the order away.`, b.id, [b.id]);
    else if (badOrder(b)) say('block-order', `${b.id}/value`, b.name, `The set order of ${b.name} is not a whole number from 1. Change it, or take it away.`, b.id, [b.parent]);
  }

  const invalidRate = (b: SoftwareBlock) => b.rateHz !== undefined && !(Number.isFinite(b.rateHz) && b.rateHz > 0);
  /** Whether a block has no rate because the one that counts around it is said to be wrong. */
  const brokenAbove = (b: SoftwareBlock): boolean => {
    let at = b.parent === undefined ? undefined : blockById(p, b.parent);
    for (const seen = new Set<SoftwareBlock>(); at && at.rateHz === undefined && !seen.has(at);) { seen.add(at); at = at.parent === undefined ? undefined : blockById(p, at.parent); }
    return !!at && invalidRate(at);
  };
  /** Blocks whose rate is said here to be wrong. Their lines are not judged by it. */
  const badRate = new Set<string>();
  const rateless = new Map<string, SoftwareBlock[]>();
  for (const b of blocks) {
    const wrong = (text: string, about = b.id) => { badRate.add(b.id); say('block-rate', about, b.name, text, b.id, [b.id, ...(b.parent === undefined ? [] : [b.parent])]); };
    const outer = b.parent === undefined ? undefined : blockById(p, b.parent);
    if (invalidRate(b)) wrong(`Block ${b.name} has a rate that is not above 0. Set another rate.`);
    // A block in no program has no rate of a parent to judge by. That is said already.
    if (b.parent !== undefined && !rootOf(p, b.id)) { badRate.add(b.id); continue; }
    if (!badRate.has(b.id) && outer && b.rateHz !== undefined) {
      if (rateOf(p, outer.id) === undefined) {
        if (!brokenAbove(b)) rateless.set(outer.id, [...(rateless.get(outer.id) ?? []), b]);
      } else if (ratioOf(p, b.id) === undefined) {
        wrong(`Block ${b.name} runs at ${b.rateHz} Hz, and ${outer.name} around it at ${rateOf(p, outer.id)} Hz. The second divided by the first must be a whole number. Change one of the rates.`);
      }
    }
    if (b.startStep === undefined || badRate.has(b.id)) continue;
    const about = `${b.id}/start`;
    const ratio = ratioOf(p, b.id);
    if (b.parent === undefined) wrong(`Block ${b.name} is a root block, so it has no start step. Take the start step away.`, about);
    else if (!(Number.isInteger(b.startStep) && b.startStep >= 1)) wrong(`The start step of ${b.name} is not a whole number from 1. Change it.`, about);
    else if (ratio === undefined) {
      if (outer && rateOf(p, b.id) === undefined && !brokenAbove(b)) wrong(`Block ${b.name} has a start step, but no rate. Set a rate, or take the start step away.`, about);
    } else if (b.startStep > ratio) wrong(`The start step of ${b.name} is ${b.startStep}, but it runs ${ratio === 1 ? 'at every step. Take the start step away' : `only every ${ratio} steps. Set a start step from 1 to ${ratio}`}.`, about);
  }
  for (const [parent, inside] of rateless) {
    const name = blockName(parent);
    inside.forEach((b) => badRate.add(b.id));
    say('block-rate', `${parent}/none`, name, `${name} has no rate, but blocks inside have one: ${few(inside.map((b) => b.name))}. Set the rate of ${name} or of a block around it.`, parent, [parent]);
  }

  /* ---------- Each parent: signals, order, loops and rates ---------- */

  /** A clash of names goes up through parents, so it is said once. It keeps each of them from being generated. */
  const said = new Map<string, BlockFault>();
  /** In ports of root blocks that somebody reads with a delay. */
  const readLate = new Set<string>();
  for (const parent of blocks) {
    const inside = childrenOf(p, parent.id);
    const lines = linesOf(p, parent.id).filter((l) => !l.call && !impossible.has(l.id));
    if (!inside.length && !lines.length) continue;
    const lineById = new Map(lines.map((l) => [l.id, l]));

    if (parent.kind !== 'logic') {
      /** By name: the producers of that name, each with a place to open. */
      const signals = new Map<string, Map<string, string>>();
      const add = (name: string, producer: string, at: string) => {
        let held = signals.get(name);
        if (!held) signals.set(name, (held = new Map()));
        if (!held.has(producer)) held.set(producer, at);
      };
      /** By name: the values of a step before that this parent keeps, as producer and number of delays. */
      const kept = new Map<string, Map<string, { delays: number; at: string }>>();
      for (const line of lines) {
        const signal = nameOf(p, line.id);
        if (!signal || !portById(p, signal.producer)) continue;
        add(signal.name, signal.producer, line.id);
        const into = portById(p, line.to);
        if (into?.direction !== 'in' || !into.delayed) continue;
        if (owner(signal.producer)!.parent === undefined && portById(p, signal.producer)!.direction === 'in') readLate.add(signal.producer);
        const delays = delaysBefore(p, line.from);
        let held = kept.get(signal.name);
        if (!held) kept.set(signal.name, (held = new Map()));
        held.set(`${signal.producer}/${delays}`, { delays, at: line.id });
      }
      // What a block makes is a variable here, also when nothing reads it.
      for (const b of inside) {
        if (b.kind === 'parent') continue;
        for (const x of b.ports) if (x.direction === 'out' && !x.call && x.calls === undefined && x.passesOn === undefined) add(x.name, x.id, x.id);
      }
      for (const [name, producers] of signals) {
        const ids = [...producers.keys()].sort();
        if (ids.length < 2) continue;
        const before = said.get(ids.join('/'));
        if (before) { before.blocks.push(parent.id); continue; }
        said.set(ids.join('/'), say('block-name', `signal/${ids.join('/')}`, name, `${ids.length} signals have the name ${name} in ${parent.name}: ${few(ids.map(end))}. They would be one variable. Give all but one of these out ports another name.`, producers.get(ids[1]), [parent.id]));
      }
      for (const [name, values] of kept) {
        if (values.size < 2 || signals.get(name)!.size > 1) continue;
        const [first] = [...values.keys()].sort();
        const producer = first.slice(0, first.lastIndexOf('/'));
        const worst = [...values.values()].sort((a, b) => b.delays - a.delays)[0];
        say('block-name', `delayed/${parent.id}/${producer}`, name,
          `In ${parent.name}, the signal ${name} of ${end(producer)} is delayed on two lines that do not carry the same value: one was delayed already on the way. Both would need the name ${name}. Take a delay away, or give the block that hands it on an out port of its own.`,
          worst.at, [parent.id]);
      }
    }

    for (const group of loops(p, parent.id)) {
      const members = new Set(group);
      const round = lines.filter((l) => {
        const into = portById(p, l.to);
        return into && !into.delayed && members.has(blockOfPort(l.from) ?? '') && members.has(blockOfPort(l.to) ?? '');
      });
      const names = few(group.map(blockName));
      say('block-loop', group.join('/'), blockName(group[0]),
        `${group.length === 1 ? `Block ${names} feeds itself` : `The blocks ${names} lead round in a circle`} without a delay${round.length ? `, by ${few(round.map((l) => `${end(l.from)} to ${end(l.to)}`))}` : ''}. Mark one of these in ports as delayed.`,
        round[0]?.id ?? group[0], [parent.id, ...group]);
    }

    const { against } = resolvedOrder(p, parent.id);
    const early = grouped(against.flatMap((id) => {
      const line = lineById.get(id);
      if (!line) return [];
      const [from, to] = [owner(line.from)!, owner(line.to)!];
      // Only a set order runs a receiver first: its own, or that of the producer.
      return [{ line, from, to, cause: to.order !== undefined ? to : from }];
    }), (x) => x.cause.id);
    for (const [cause, found] of early) {
      const [{ line, cause: b }] = found;
      say('block-order', cause, b.name,
        `In ${parent.name}, the set order of ${b.name} runs a block before the block that feeds it: ${few(found.map((x) => `${x.to.name} before ${x.from.name} (${end(x.line.from)} to ${end(x.line.to)})`))}. Change the set order, or mark the in port as delayed.`,
        line.id, [parent.id]);
    }
    for (const [order, same] of grouped(inside.filter((b) => b.order !== undefined && !badOrder(b)), (b) => String(b.order))) {
      if (same.length < 2) continue;
      say('block-order', `${parent.id}/${same.map((b) => b.id).join('/')}`, same[0].name, `In ${parent.name}, ${few(same.map((b) => b.name))} have the same set order, ${order}. Give each its own order.`, same[1].id, [parent.id]);
    }

    // The lines in a logic diagram join no rates.
    if (parent.kind === 'logic') continue;
    for (const id of rateCrossings(p, parent.id)) {
      const line = lineById.get(id);
      if (!line) continue;
      const [from, to] = [owner(line.from)!, owner(line.to)!];
      if (badRate.has(from.id) || badRate.has(to.id)) continue;
      say('block-rate', id, end(id), `${lineText(line.from, line.to)} joins two rates, ${rateOf(p, from.id)} Hz and ${rateOf(p, to.id)} Hz. Mark the port that it feeds as a rate change.`, id, [parent.id]);
    }
    for (const line of lines) {
      const into = portById(p, line.to);
      if (!into?.rateChange || !portById(p, line.from)) continue;
      const [from, to] = [rateOf(p, blockOfPort(line.from)!), rateOf(p, blockOfPort(line.to)!)];
      if (from === undefined || to === undefined || ratesDiffer(from, to)) continue;
      say('block-rate', line.id, end(line.id), `${lineText(line.from, line.to)} is marked as a rate change, but both ends run at ${from} Hz. Take the rate change away.`, line.id, [parent.id], 'Warning');
    }
  }

  /* ---------- Signals that nothing makes, or that have no first value ---------- */

  for (const round of handedRound(p)) {
    const ports = round.map((id) => ({ port: portById(p, id)!, block: owner(id)! }));
    if (ports.some(({ port, block }) => impossible.has(port.id) || !rootOf(p, block.id))) continue;
    // The outermost blocks on the way are neighbours, and the circle is closed between them.
    const depth = (b: SoftwareBlock) => { let n = 0; for (let at: SoftwareBlock | undefined = b; at?.parent !== undefined; at = blockById(p, at.parent)) n++; return n; };
    const depths = ports.map((x) => depth(x.block));
    const least = Math.min(...depths);
    const late = ports.find((x, i) => depths[i] === least && x.port.direction === 'in' && x.port.delayed);
    // Without a delay there it is a loop, which is said.
    if (!late) continue;
    say('block-loop', round.join('/'), dotted(late.block, late.port), `In ${blockName(late.block.parent!)}, the value of ${dotted(late.block, late.port)} is only handed round in a circle, by ${few(round.map(end))}. No block makes it. Draw the line from a port that makes a value.`, late.port.id, [late.block.parent!, ...new Set(ports.map((x) => x.block.id))]);
  }
  for (const id of readLate) {
    const [b, x] = [owner(id)!, portById(p, id)!];
    // An optional port without a line has a first value of its own, which is looked at with its type.
    if (x.optional || x.initial !== undefined || untyped.has(id) || !x.type || broken.has(x.type.base)) continue;
    const held = heldAs(x.type);
    if (!held || unwritten(held) !== undefined) continue;
    const type = typeById(p, x.type.base)!.name;
    say('block-type', id, dotted(b, x), `Port ${dotted(b, x)} is read with a delay, and ${type} has no value with the number 0 for the first step. Mark the port optional and choose its first value, or give a value of ${type} the number 0.`, id, [b.id]);
  }
  return out;
}

/** By rule and record, so that the order does not follow from the place in a list. */
export const faultsOf: (p: Project) => readonly BlockFault[] = once((p: Project) => (p.blocks?.length || p.blockTypes?.length ? find(p) : []).sort((a, b) => {
  const [x, y] = [`${a.rule} ${a.about}`, `${b.rule} ${b.about}`];
  return x < y ? -1 : x > y ? 1 : 0;
}));

/** The errors that keep a block from being generated, as sentences. */
export function blockFaults(p: Project, blockId: string): string[] {
  return faultsOf(p).filter((f) => f.level === 'Error' && f.blocks.includes(blockId)).map((f) => f.text);
}
