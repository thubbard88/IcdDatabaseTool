import { renderTemplate } from '../../jinja';
import type { Project } from '../../model/types';
import { durationsIn, parts, readValue, type Condition, type Duration, type Value } from '../chart/condition';
import { chartFaults, type ChartFaultKind } from '../chart/faults';
import { parseCondition } from '../chart/parse';
import { chartOf } from '../chart/record';
import { inOrder, isInner, staysIn, stateTree } from '../chart/tree';
import type { Chart, ChartAction, ChartPort, ChartState, ChartTransition } from '../chart/types';
import { firstValue, kindOf, valueIn } from '../chart/values';
import { blockById, blockPath } from '../find';
import type { BaseType, Scalar, ValueType } from '../logic/basics';
import { compareCpp, CPP_TYPES, EXACT_CPP, literal } from '../logic/cpp';
import { stepTimeOf } from '../order';
import { stepsOf, stepsPast } from '../steps';
import { headerOf } from './header';
import { CHART_TEMPLATE } from './templates/chart';
import { banner, commentLine, cppNameRefusal } from './types';

/**
 * The C++ of a chart block (#446): its header and one .cpp file. It does, step for step, what chart/step.ts does, and the
 * rules are those of docs/design/software-blocks-charts.md. Every counter is a number of steps, worked out here from the
 * time and the step time of the block. The code has no loop, no heap, no exception and no arithmetic but counting up.
 */

/** With these a chart runs as a person wants it, as in checks/charts.ts. Every other fault is an error, and nothing is generated. */
const WARNINGS: readonly ChartFaultKind[] = ['unreachable', 'enters-again', 'never-assigned'];

export interface ChartCpp {
  header: string;
  /** The .cpp file. It includes the header by its path from icd_blocks. */
  code: string;
  /** The enumerator of each leaf state, by the ID of the state. Their numbers count from 1, in this order. 0 is NotStarted. */
  states: { id: string; name: string }[];
}

const typeOf = (p: ChartPort): BaseType => (p.enumeration ? { ...p.enumeration, base: p.type as never } : p.type as ValueType);
const held = (port: ChartPort, v: Exclude<Value, { kind: 'name' }>): string =>
  (v.kind === 'enum' ? `types::${v.type}::${v.name}` : literal(typeOf(port), (valueIn(v, port) as { value: Scalar }).value));
const cppOf = (p: ChartPort): string => (p.enumeration ? `types::${p.enumeration.name}` : CPP_TYPES[p.type as ValueType]);

/** Gives each thing a name in C++ that no other has. */
function namer(taken: readonly string[]) {
  const used = new Set(taken);
  return (prefix: string, words: readonly string[], id: string): string => {
    const clean = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const stem = words.map(clean).filter(Boolean).join('_');
    let name = prefix + (stem && (prefix || /^[A-Za-z]/.test(stem)) ? stem : `S${stem}`);
    if (used.has(name) || cppNameRefusal(name)) name = [name, clean(id)].filter(Boolean).join('_').replace(/_+/g, '_');
    for (let n = 2, base = name; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    return name;
  };
}

interface Text { code: string; join?: 'and' | 'or'; compare?: boolean }
/** "if (a > 1)", and not "if ((a > 1))", of which clang warns. */
const ifOf = (t: Text) => (t.compare ? `if ${t.code}` : `if (${t.code})`);
const compare = (op: string, a: string, b: string): Text => ({ code: compareCpp(op, a, b), compare: true });

/** Whether a line of code reads `in`: as in.x, or hands it on. A comment or a state called "in" does not count. */
const readsIn = (lines: readonly string[]) => lines.some((l) => /(?<![\w:])in[.)]/.test(l.split('//')[0]));

function body(chart: Chart, dt: number | undefined) {
  const tree = stateTree(chart);
  const ports = new Map(chart.ports.map((p) => [p.name, p]));
  const states: ChartState[] = [];
  const walk = (of: string | undefined) => { for (const s of tree.children(of)) { states.push(s); walk(s.id); } };
  walk(undefined);
  const leaves = states.filter((s) => !tree.children(s.id).length);
  const out = new Map(states.map((s) => [s.id, chart.transitions.filter((t) => t.from === s.id).sort((a, b) => a.order - b.order)]));
  // Each condition is read once: its durations are known by their object.
  const read = new Map(chart.transitions.map((t) => [t, (parseCondition(t.condition, chart.ports) as { value: Condition }).value]));
  const conditionOf = (t: ChartTransition): Condition => read.get(t)!;

  const member = namer(['init', 'step', 'state', 'stateFault', 'state_', 'stateFault_', 'start', 'exitTo', 'State', 'Block', 'In', 'Out']);
  const value = namer(['NotStarted']);
  const pathNames = (id: string) => tree.path(id).map((x) => tree.byId.get(x)!.name);
  const enumerator = new Map(leaves.map((s) => [s.id, value('', pathNames(s.id), s.id)]));
  const stem = namer([]);
  const stemOf = new Map(states.map((s) => [s.id, stem('', pathNames(s.id), s.id)]));
  const fn = (kind: string, id: string) => `${kind}_${stemOf.get(id)}`;

  /** "B" in "A" (ID), for a comment. */
  const said = (id: string) => commentLine(`${pathNames(id).reverse().map((n) => `"${n}"`).join(' in ')} (${id})`);

  const fields: string[] = [];
  const resets: string[] = [];
  const field = (comment: string, type: string, name: string, start: string) => {
    // A name can hold the signs that begin or end such a comment. Compilers warn of the first inside one.
    fields.push(`/** ${commentLine(comment).replace(/\/(?=\*)/g, '/ ').replace(/\*(?=\/)/g, '* ')} */`, `${type} ${name} = ${start};`);
    resets.push(`${name} = ${start};`);
  };
  field('The active leaf state.', 'State', 'state_', 'State::NotStarted');
  field('Set when state_ held no state of the chart, and init() and start() were run because of it.', 'bool', 'stateFault_', 'false');

  const kept = chart.ports.filter((p) => p.direction === 'out' && kindOf(p));
  const keptName = new Map(kept.map((p) => [p.name, member('out_', [p.name], p.id)]));
  for (const p of kept) field(`The out port ${p.name}, which keeps its value until an action sets it (R16).`, cppOf(p), keptName.get(p.name)!, literal(typeOf(p), (firstValue(p) as { value: Scalar }).value));

  /** The count of after() of each state, and of each duration() of each transition, with the number at which it stops. */
  const since = new Map<string, { name: string; most: number }>();
  const counts = new Map<Duration, { name: string; reach: number }>();
  const timeText = (seconds: number) => `${seconds} s at a step of ${dt} s`;
  for (const s of states) {
    const afters: number[] = [];
    for (const t of out.get(s.id)!) {
      const c = conditionOf(t);
      afters.push(...parts(c).flatMap((x) => (x.kind === 'after' ? [x.seconds] : [])));
      durationsIn(c).forEach((x, i) => {
        // The first step at which the condition is true counts 1, and no time has passed then (R18).
        const reach = (x.op === '>=' || x.op === '<' ? stepsOf(x.seconds, dt) : stepsPast(x.seconds, dt)) + 1;
        const name = member('held_', [t.id, String(i + 1)], t.id);
        counts.set(x, { name, reach });
        field(`duration() number ${i + 1} of transition ${t.id}: ${reach} is ${reach - 1} steps after the first true one, ${timeText(x.seconds)}. It stops there.`, 'std::uint32_t', name, '0U');
      });
    }
    if (!afters.length) continue;
    const most = Math.max(...afters.map((x) => stepsOf(x, dt)));
    const name = member('since_', [stemOf.get(s.id)!], s.id);
    since.set(s.id, { name, most });
    field(`Steps since ${said(s.id)} was entered, for after(): it stops at ${most}, ${timeText(Math.max(...afters))}.`, 'std::uint32_t', name, '0U');
  }

  const expression = (c: Condition): Text => {
    switch (c.kind) {
      case 'boolean': return { code: String(c.value) };
      case 'name': return { code: `in.${c.name}` };
      case 'not': { const of = expression(c.of); return { code: of.join ? `!(${of.code})` : `!${of.code}` }; }
      case 'and': case 'or': {
        const side = (x: Condition) => { const t = expression(x); return t.join && t.join !== c.kind ? `(${t.code})` : t.code; };
        return { code: `${side(c.left)} ${c.kind === 'and' ? '&&' : '||'} ${side(c.right)}`, join: c.kind };
      }
      case 'compare': {
        const port = [c.left, c.right].flatMap((x) => (x.kind === 'name' ? [ports.get(x.name)!] : []))[0];
        const side = (x: Condition) => (x.kind === 'name' ? `in.${x.name}` : held(port, x as Exclude<Value, { kind: 'name' }>));
        return compare(c.op, side(c.left), side(c.right));
      }
      case 'duration': {
        const { name, reach } = counts.get(c)!;
        return compare(c.op === '>=' || c.op === '>' ? '>=' : '<', name, `${reach}U`);
      }
      case 'after': return compare('>=', sinceNow, `${stepsOf(c.seconds, dt)}U`);
      default: throw new Error('A number is not a condition.');
    }
  };
  /** The counter of after() of the source of the condition that is being written. */
  let sinceNow = '';

  const actions = (list: ChartAction[] | undefined) => (list ?? []).map((a) => {
    const v = (readValue(a.value) as { value: Value }).value;
    return `${keptName.get(a.port)} = ${v.kind === 'name' ? `in.${v.name}` : held(ports.get(a.port)!, v)};`;
  });

  const functions: { lines: string[] }[] = [];
  const declarations: string[] = [];
  /** A function of the class. `in` has no name where nothing reads it, so that no compiler warns. */
  const add = (result: 'void' | 'bool', name: string, comment: string, lines: string[]) => {
    const reads = readsIn(lines);
    declarations.push(`${result} ${name}(const In& in);`);
    functions.push({ lines: [`// ${comment}`, `${result} Block::${name}(const In&${reads ? ' in' : ''}) {`, ...lines.map((l) => `  ${l}`), '}'] });
  };

  const enters = new Set(states.filter((s) => s.entry?.length || since.has(s.id) || out.get(s.id)!.some((t) => durationsIn(conditionOf(t)).length)).map((s) => s.id));
  const exits = new Set(states.filter((s) => s.exit?.length).map((s) => s.id));
  /** From outside in to the target, then on by the default transitions to a leaf (R3, R11). */
  const entered = (to: string, stays: string | undefined): string[] => {
    const path = tree.path(to);
    const ids = path.slice(stays === undefined ? 0 : path.indexOf(stays) + 1);
    for (let next = tree.byId.get(to)!.start; next !== undefined; next = tree.byId.get(next)!.start) ids.push(next);
    return ids;
  };
  const leafOf = (to: string): string => { let at = to; while (tree.byId.get(at)!.start !== undefined) at = tree.byId.get(at)!.start!; return at; };
  const goIn = (to: string, stays: string | undefined) => [
    ...entered(to, stays).filter((id) => enters.has(id)).map((id) => `${fn('enter', id)}(in);`),
    `state_ = State::${enumerator.get(leafOf(to))};`,
  ];
  /** Some transition needs the exit actions. */
  let leaving = false;

  const transition = (t: ChartTransition): string[] => {
    const stays = staysIn(tree, t.from, t.to);
    const remain = stays === undefined ? 0 : tree.path(stays).length;
    const inner = isInner(tree, t);
    const words = (t.condition ?? '').trim() ? (t.condition ?? '').trim().split('\n') : ['always'];
    // Whether a state that this transition can leave has an exit action.
    const exit = [...exits].some((id) => {
      const path = tree.path(id);
      return path.length > remain && (stays === undefined || path.includes(stays)) && (path.includes(t.from) || tree.path(t.from).includes(id));
    });
    leaving ||= exit;
    return [
      commentLine(`// Transition ${t.id}${inner ? ' (inner)' : ''}, order ${t.order}, from "${tree.byId.get(t.from)!.name}" to "${tree.byId.get(t.to)!.name}":`),
      ...words.map((w) => commentLine(`//   ${w.trim()}`)),
      `${ifOf(expression(conditionOf(t)))} {`,
      ...(exit ? [`  exitTo(${remain}U, in);  // leaves all but the ${remain} outermost active states`] : []),
      `  // enters ${entered(t.to, stays).map(said).join(', then ') || `nothing: ${said(t.to)} stays active`}`,
      ...goIn(t.to, stays).map((l) => `  ${l}`),
      '  return true;',
      '}',
    ];
  };

  add('void', 'start', 'The first step only goes in (R2, R3).', goIn(chart.start!, undefined));
  const has = { leave: new Set<string>(), inner: new Set<string>(), during: new Set<string>(), count: new Set<string>() };
  for (const s of states) {
    sinceNow = since.get(s.id)?.name ?? '';
    const own = out.get(s.id)!;
    const timed = since.get(s.id);
    const counting = timed ? [`if (${timed.name} < ${timed.most}U) ++${timed.name};`] : [];
    const entering = timed ? [`${timed.name} = 0U;`] : [];
    for (const t of own) {
      for (const d of durationsIn(conditionOf(t))) {
        const { name, reach } = counts.get(d)!;
        const test = ifOf(expression(d.of));
        const comment = commentLine(`// transition ${t.id}: ${t.condition}`);
        counting.push(comment, `${test} {`, `  if (${name} < ${reach}U) ++${name};`, '} else {', `  ${name} = 0U;`, '}');
        entering.push(comment, `${name} = 0U;`, `${test} ${name} = 1U;`);
      }
    }
    if (counting.length) { has.count.add(s.id); add('void', fn('count', s.id), `The times of ${said(s.id)}, before any transition is looked at (R19).`, counting); }
    if (enters.has(s.id)) add('void', fn('enter', s.id), `Entering ${said(s.id)}: its times start, then its entry actions.`, [...entering, ...actions(s.entry)]);
    for (const inner of [false, true]) {
      const sort = own.filter((t) => isInner(tree, t) === inner);
      if (!sort.length) continue;
      const kind = inner ? 'inner' : 'leave';
      has[kind].add(s.id);
      add('bool', fn(kind, s.id), `${inner ? 'The inner transitions' : 'The transitions that leave'} ${said(s.id)}, by their order. True when one is taken.`, [...sort.flatMap(transition), 'return false;']);
    }
    if (s.during?.length) { has.during.add(s.id); add('void', fn('during', s.id), `The during actions of ${said(s.id)}.`, actions(s.during)); }
    if (exits.has(s.id)) add('void', fn('exit', s.id), `The exit actions of ${said(s.id)}.`, actions(s.exit));
  }

  if (leaving) {
    declarations.push('void exitTo(std::uint32_t remain, const In& in);');
    const cases = leaves.flatMap((leaf) => {
      const path = tree.path(leaf.id);
      const lines = path.map((id, at) => (exits.has(id) ? `      if (remain <= ${at}U) ${fn('exit', id)}(in);` : '')).filter(Boolean).reverse();
      return lines.length ? [`    case State::${enumerator.get(leaf.id)}:`, ...lines, '      break;'] : [];
    });
    functions.push({ lines: [
      '// The exit actions from the leaf outwards (R11), until only `remain` states are left active.',
      'void Block::exitTo(std::uint32_t remain, const In& in) {', '  switch (state_) {', ...cases,
      '    default:  // no exit action in this state', '      break;', '  }', '}',
    ] });
  }

  const cases = leaves.flatMap((leaf) => {
    const path = tree.path(leaf.id);
    return [
      `    case State::${enumerator.get(leaf.id)}:`,
      ...path.filter((id) => has.count.has(id)).map((id) => `      ${fn('count', id)}(in);`),
      ...path.flatMap((id) => {
        const lines = [
          ...(has.leave.has(id) ? [`      if (${fn('leave', id)}(in)) break;`] : []),
          ...(has.during.has(id) ? [`      ${fn('during', id)}(in);`] : []),
          ...(has.inner.has(id) ? [`      if (${fn('inner', id)}(in)) break;`] : []),
        ];
        return lines.length ? [`      // ${said(id)}`, ...lines] : [];
      }),
      '      break;',
    ];
  });
  const step = [
    '  switch (state_) {',
    '    case State::NotStarted:',
    '      start(in);',
    '      break;',
    ...cases,
    '    default:  // No state of the chart: the memory was damaged, so none of it is used. This step is a first step.',
    '      init();',
    '      stateFault_ = true;',
    '      start(in);',
    '      break;',
    '  }',
    ...kept.map((p) => `  out.${p.name} = ${keptName.get(p.name)};`),
  ];
  if (!kept.length) step.unshift('  static_cast<void>(out);');

  const publicLines = [
    '/** The active leaf state. NotStarted before the first step. */',
    'enum class State : std::uint32_t {',
    '  NotStarted = 0,',
    ...leaves.map((s, i) => `  ${enumerator.get(s.id)} = ${i + 1},  // ${said(s.id)}`),
    '};',
    'State state() const { return state_; }',
    '/** True once the memory held no state of the chart, until init() is called. That step began the chart again, as after init(). */',
    'bool stateFault() const { return stateFault_; }',
  ].map((l) => `  ${l}`);
  return {
    step, functions, resets, publicLines,
    privateLines: [...fields, ...declarations].map((l) => `  ${l}`),
    states: leaves.map((s) => ({ id: s.id, name: enumerator.get(s.id)! })),
  };
}

/** The header and the code of a chart block, or why there is none. `source` is the text of icd.source. */
export function chartCpp(p: Project, blockId: string, source: string): ChartCpp | { leftOut: string } {
  const block = blockById(p, blockId);
  if (block?.kind !== 'chart') return { leftOut: `There is no chart block ${blockId}.` };
  const path = blockPath(p, blockId);
  const title = path.join('/') || block.name;
  // In one fixed order, so that the same chart gives the same bytes (R29).
  const chart = inOrder(chartOf(p, blockId));
  const dt = stepTimeOf(p, blockId);
  const errors = chartFaults(chart, dt).filter((f) => !WARNINGS.includes(f.kind));
  if (errors.length) return { leftOut: `Block ${title} is not generated. ${errors.map((f) => f.text).join(' ')}` };
  // The header first: it refuses names that C++ cannot take, which the code would use.
  const checked = headerOf(p, blockId, source);
  if ('leftOut' in checked) return checked;
  const made = body(chart, dt);
  const header = headerOf(p, blockId, source, { includes: ['<cstdint>'], publicLines: made.publicLines, privateLines: made.privateLines }) as { text: string };
  const file = `icd_blocks/${path.join('/')}`;
  return {
    header: header.text,
    code: renderTemplate(CHART_TEMPLATE, {
      banner: banner(`Block ${title}`, source),
      header: `${file}.hpp`,
      exact: EXACT_CPP,
      namespace: ['icd_blocks', ...path].join('::'),
      init: made.resets,
      step: made.step,
      functions: made.functions,
    }),
    states: made.states,
  };
}
