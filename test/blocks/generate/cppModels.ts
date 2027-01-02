import type { Project } from '../../../src/core/model/types';
import { blockFiles } from '../../../src/core/blocks/generate/files';
import { glueOf } from '../../../src/core/blocks/generate/glue';
import { headerOf } from '../../../src/core/blocks/generate/header';
import { typesHeader } from '../../../src/core/blocks/generate/types';
import { blockPath } from '../../../src/core/blocks/find';
import { standInParts } from './standIns';
import { BLOCK, PORT, withBlocks } from '../fixture';
import { classHarness, functionHarness, harnessFiles } from './harnessModels';
import { block, blockId, enumeration, in_, of, opaque, out, portId, program, signature, struct, typeId, valueId } from './programs';

/**
 * The programs whose block headers are compiled in test/cpp (#433). scripts/blockCpp.mjs writes their files before each
 * compile, and test/blocks/generate/header.test.ts holds the checked-in files of test/cpp/cases against them.
 */

const SOURCE = 'working copy on baseline B1';

/** types.hpp, and the header and calls.hpp of each of these blocks, by path. With `calling`, a parent gets its calling code too. Throws when one is left out. */
export function filesFor(p: Project, roots: string[], ids: string[], calling = false): Record<string, string> {
  const types = typesHeader(p, roots, SOURCE);
  if (types.leftOut.length) throw new Error(types.leftOut.map((x) => x.reason).join('\n'));
  const files: Record<string, string> = { 'icd_blocks/types.hpp': types.text };
  for (const id of ids) {
    const made = calling && p.blocks!.find((b) => b.id === id)!.kind === 'parent' ? glueOf(p, id, SOURCE) : headerOf(p, id, SOURCE, calling ? standInParts(p.blocks!.find((b) => b.id === id)!) : undefined);
    if ('leftOut' in made) throw new Error(made.leftOut);
    const path = `icd_blocks/${blockPath(p, id).join('/')}`;
    files[`${path}.hpp`] = 'header' in made ? made.header : made.text;
    if ('code' in made && 'header' in made) files[`${path}.cpp`] = made.code;
    if (made.calls) files[`${path}/calls.hpp`] = made.calls;
  }
  return files;
}

/** A root with two function blocks. Enumerations, a struct, and types that exist in types/nav.hpp of the case. */
export function functionProgram(): Project {
  const [mode, wide, reason, state, vector, item, nav] = [1, 2, 3, 4, 5, 6, 7].map(typeId);
  const types = [
    enumeration(1, 'Mode', 'uint8', [['Standby', '0'], ['Active', '1']]),
    enumeration(2, 'Wide', 'int64', [['Lowest', '-9223372036854775808'], ['Zero', '0']]),
    enumeration(3, 'Reason', 'uint16', [['None', '0'], ['Lost', '700']], { header: 'types/nav.hpp', cppName: 'nav::Reason' }),
    struct(4, 'State', [['altitude', of('double', { unit: 'ft' })], ['flags', of('uint8', { length: 4 })], ['reason', of(reason)]], { header: 'types/nav.hpp', cppName: 'nav::State', initial: 'nav::State{100.0, {}, nav::Reason::None, 7}' }),
    opaque(5, 'Vector', 'nav::Vec<float, 3>', { header: 'types/nav.hpp', initial: 'nav::Vec<float, 3>{{1.0f, 2.0f, 3.0f}}' }),
    opaque(6, 'ItemRef', 'const nav::Item*', { header: 'types/nav.hpp' }),
    struct(7, 'NavState', [['altitude', of('double', { unit: 'ft' }), '2.5'], ['flags', of('uint8', { length: 4 }), '3'], ['mode', of(mode), valueId(1, 2)], ['wide', of(wide), valueId(2, 1)], ['gain', of('float'), '1'], ['big', of('uint64'), '18446744073709551615'], ['state', of(state)], ['many', of(vector, { length: 2 })]]),
    opaque(8, 'Raw', 'const void*'),
    // No value has the number 0, and nobody can choose a first value for a port that hand code fills.
    enumeration(9, 'Kind', 'uint8', [['Left', '1'], ['Right', '2']]),
  ];
  const mix = block(2, 'mix', 'code', [
    in_('pitch', of('double', { unit: 'deg' }), { from: portId(1, 1) }),
    in_('flags', of('uint8', { length: 4 }), { from: portId(1, 2) }),
    in_('reason', of(reason), { from: portId(1, 3) }),
    in_('state', of(state), { optional: true }),
    in_('item', of(item), { optional: true }),
    // Names that the header itself uses in front of "::".
    in_('std', of('int32'), { optional: true }),
    in_('types', of(mode), { optional: true }),
    out('nav_state', of(nav)),
    out('vector', of(vector)),
  ], { parent: blockId(1), description: 'Makes one state of all sources.', source: { form: 'function' }, lowLevel: [{ id: 'LLR-1', title: 'Mix the sources' }] });
  const gaps = block(3, 'gaps', 'code', [in_('value', of('int32'), { from: portId(1, 4) }), out('one', of('int32')), out('two', of('int32'))], { parent: blockId(1), description: 'Is there a gap??/\nEnds with a backslash?\\\nAnd with ??\\' });
  const root = block(1, 'exec', 'parent', [
    in_('pitch', of('double', { unit: 'deg' })),
    in_('flags', of('uint8', { length: 4 }), { initial: '9' }),
    in_('reason', of(reason)),
    in_('value', of('int32'), { initial: '-2147483648' }),
    in_('state', of(state)),
    in_('vector', of(vector)),
    out('mode', of(mode)),
    out('least', of('int64'), { initial: '-9223372036854775808' }),
    in_('raw', of(typeId(8))),
    in_('kind', of(typeId(9))),
    out('largest', of('float'), { initial: '3.40282347e+38' }),
  ]);
  return program([root, mix, gaps], types);
}

/** A class block that provides a call, a function block and a class block that call it, and a call out of the program. */
export function classProgram(): Project {
  const handle = typeId(1);
  const types = [opaque(1, 'Handle', 'queue::Handle', { header: 'queue/handle.hpp', initial: 'queue::Handle{0}' })];
  const read = signature([['scale', of('uint32'), 'in'], ['ticks', of('uint64'), 'out']], of('bool'));
  const beep = signature([['count', of('int32'), 'in']]);
  const filter = block(2, 'filter', 'code', [
    in_('altitude', of('double', { unit: 'ft' }), { from: portId(1, 1) }),
    out('smooth', of('double', { unit: 'ft' })),
    in_('read_clock', undefined, { call: read }),
    in_('queue', of(handle), { optional: true }),
    out('queue_out', undefined, { passesOn: portId(2, 4) }),
  ], { parent: blockId(1), source: { form: 'class' } });
  const user = block(3, 'user', 'code', [
    out('read_clock', undefined, { call: read, calls: portId(2, 3) }),
    out('beep', undefined, { call: beep, calls: portId(1, 2) }),
    out('time', of('uint64')),
  ], { parent: blockId(1) });
  const logger = block(4, 'logger', 'code', [
    out('read_clock', undefined, { call: read, calls: portId(2, 3) }),
    out('count', of('uint32')),
  ], { parent: blockId(1), source: { form: 'class' } });
  const root = block(1, 'exec', 'parent', [in_('altitude', of('double', { unit: 'ft' })), out('beep', undefined, { call: beep })]);
  return program([root, filter, user, logger], types);
}

/** The program of test/blocks/fixture.ts, with a parent inside the root: the headers that nobody writes code for. */
export function formsProgram(): Project {
  const p = withBlocks();
  const inner = block(1, 'inner', 'parent', [in_('value', of('double', { unit: 'ft' }), { from: PORT.altitude }), out('high', of('bool'), { from: portId(1, 1) })], { parent: BLOCK.exec });
  return { ...p, blocks: [...p.blocks!, inner].sort((a, b) => (a.id < b.id ? -1 : 1)) };
}

/** The blocks that the files which must not compile are written against. Only `uses` has a rate. */
export function refusedProgram(): Project {
  const types = [
    enumeration(1, 'Reason', 'uint16', [['None', '0'], ['Lost', '700']], { header: 'types/nav.hpp', cppName: 'nav::Reason' }),
    struct(2, 'State', [['altitude', of('double')]], { header: 'types/nav.hpp', cppName: 'nav::State' }),
  ];
  const nav = block(2, 'nav_filter', 'code', [in_('pitch', of('double'), { from: portId(1, 1) }), in_('flags', of('uint8', { length: 4 }), { from: portId(1, 2) }), out('alt', of('double'))], { parent: blockId(1) });
  const alt = block(3, 'alt_filter', 'code', [in_('value', of('double'), { from: portId(2, 3) }), out('altitude', of('double'))], { parent: blockId(1), source: { form: 'class' } });
  const uses = block(4, 'uses', 'code', [in_('reason', of(typeId(1)), { optional: true }), in_('state', of(typeId(2)), { optional: true })], { parent: blockId(1), rateHz: 50 });
  return program([block(1, 'exec', 'parent', [in_('pitch', of('double')), in_('flags', of('uint8', { length: 4 }))]), nav, alt, uses], types);
}

/**
 * The program of the case block-calls: six blocks on two levels and at two rates and more. A class block that hands a value
 * on and provides a call, a parent at half the rate, which starts at step 2, with a function block that calls across it and
 * a chart whose answer comes back one step later, a logic block behind the parent and a monitor at a quarter of the rate.
 */
export function callingProgram(): Project {
  const [int, read] = [() => of('int32'), signature([['offset', of('int32'), 'in']], of('int32'))];
  const root = block(1, 'exec', 'parent', [in_('altitude', int()), out('alarm', of('bool'), { from: portId(8, 3), rateChange: true }), out('active', of('bool'), { from: portId(7, 2) })], { rateHz: 100 });
  const filter = block(2, 'filter', 'code', [
    in_('altitude', int(), { from: portId(1, 1) }),
    out('smooth', int()),
    out('raw', int(), { passesOn: portId(2, 1) }),
    in_('read_clock', undefined, { call: read }),
  ], { parent: blockId(1), source: { form: 'class' } });
  const guidance = block(3, 'guidance', 'parent', [
    in_('value', int(), { from: portId(2, 2), rateChange: true }),
    out('command', int(), { from: portId(5, 2) }),
    out('read_clock', undefined, { call: read, calls: portId(2, 4) }),
  ], { parent: blockId(1), rateHz: 50, startStep: 2 });
  const law = block(4, 'law', 'code', [
    in_('value', int(), { from: portId(3, 1) }),
    in_('previous', int(), { from: portId(5, 2), delayed: true }),
    out('wanted', int()),
    out('read_clock', undefined, { call: read, calls: portId(3, 3) }),
  ], { parent: blockId(3), source: { form: 'function' } });
  const limit = block(5, 'limit', 'chart', [in_('wanted', int(), { from: portId(4, 3) }), out('limited', int(), { initial: '7' })], { parent: blockId(3) });
  const modes = block(7, 'modes', 'logic', [in_('command', int(), { from: portId(3, 2), rateChange: true }), out('high', of('bool'), { initial: 'true' })], { parent: blockId(1) });
  const monitor = block(8, 'monitor', 'code', [
    in_('raw', int(), { from: portId(2, 3), rateChange: true }),
    in_('high', of('bool'), { from: portId(7, 2), rateChange: true }),
    out('alarm', of('bool')),
  ], { parent: blockId(1), rateHz: 25, startStep: 3, source: { form: 'function' } });
  const [low, high] = [`${blockId(5)}-S100001`, `${blockId(5)}-S100002`];
  limit.chart = {
    start: low,
    states: [
      { id: low, name: 'Low', entry: [{ id: `${low}-A100001`, port: portId(5, 2), value: '100' }] },
      { id: high, name: 'High', entry: [{ id: `${high}-A100001`, port: portId(5, 2), value: '150' }] },
    ],
    transitions: [
      { id: `${blockId(5)}-T100001`, from: low, to: high, condition: 'wanted > 150', order: 1 },
      { id: `${blockId(5)}-T100002`, from: high, to: low, condition: 'wanted <= 150', order: 1 },
    ],
  };
  const over = `${blockId(7)}-E100001`;
  modes.logic = { elements: [{ id: over, name: 'over', kind: 'compare', from: { 1: portId(7, 1) }, op: '>', value: ['120'], type: { base: 'int32' } }] };
  modes.ports[1].from = over;
  return program([root, filter, guidance, law, limit, modes, monitor]);
}

/**
 * The program of the case block-handles (#451). An opaque type, whose header only the compiler reads, goes through three
 * blocks and a parent. A class block inside the parent provides two calls: one to two blocks outside the parent at two
 * rates, and one from outside the program. It calls a block that calls it back, and a function that hand code outside the
 * program provides. Checks warns of the circle and of the two rates, and the program is written all the same.
 */
export function handlesProgram(): Project {
  const types = [
    opaque(1, 'Handle', 'queue::Handle', { header: 'queue/handle.hpp' }),
    enumeration(2, 'Mode', 'uint8', [['Standby', '0'], ['Active', '1']]),
  ];
  const [handle, mode, int] = [() => of(typeId(1)), () => of(typeId(2)), () => of('int32')];
  const read = signature([['scale', int(), 'in'], ['ticks', of('uint64'), 'out']], of('bool'));
  const poke = signature([['value', int(), 'in']], int());
  const ping = signature([['mode', mode(), 'in']]);
  const beep = signature([['count', int(), 'in']]);
  const root = block(1, 'exec', 'parent', [
    in_('seed', int()),
    out('total', int(), { from: portId(6, 4), rateChange: true }),
    out('beep', undefined, { call: beep }),
    in_('poke', undefined, { call: poke, calls: portId(4, 5) }),
  ], { rateHz: 100 });
  const source = block(2, 'source', 'code', [in_('seed', int(), { from: portId(1, 1) }), out('made', handle())], { parent: blockId(1), source: { form: 'function' } });
  const relay = block(3, 'relay', 'code', [
    in_('made', handle(), { from: portId(2, 2) }),
    out('onward', undefined, { passesOn: portId(3, 1) }),
    out('read', undefined, { call: read, calls: portId(4, 3) }),
  ], { parent: blockId(1), source: { form: 'class' } });
  const stage = block(4, 'stage', 'parent', [
    in_('queue', handle(), { from: portId(3, 2) }),
    out('queue_out', handle(), { from: portId(5, 2) }),
    in_('read', undefined, { call: read, calls: portId(5, 3) }),
    out('ping', undefined, { call: ping, calls: portId(7, 1) }),
    in_('poke', undefined, { call: poke, calls: portId(5, 4) }),
    out('beep', undefined, { call: beep, calls: portId(1, 3) }),
  ], { parent: blockId(1) });
  const keeper = block(5, 'keeper', 'code', [
    in_('queue', handle(), { from: portId(4, 1) }),
    out('queue_out', handle()),
    in_('read', undefined, { call: read }),
    in_('poke', undefined, { call: poke }),
    out('ping', undefined, { call: ping, calls: portId(4, 4) }),
    out('beep', undefined, { call: beep, calls: portId(4, 6) }),
  ], { parent: blockId(4), source: { form: 'class' } });
  const sink = block(6, 'sink', 'code', [
    in_('queue', handle(), { from: portId(4, 2), rateChange: true }),
    out('read', undefined, { call: read, calls: portId(4, 3) }),
    in_('unused', handle(), { optional: true }),
    out('total', int()),
  ], { parent: blockId(1), rateHz: 50, source: { form: 'function' } });
  const echo = block(7, 'echo', 'code', [
    in_('ping', undefined, { call: ping }),
    out('read', undefined, { call: read, calls: portId(4, 3) }),
  ], { parent: blockId(1), source: { form: 'class' } });
  return program([root, source, relay, stage, keeper, sink, echo], types);
}

/** The header of the existing types of `refusedProgram`. With a DRIFTED_ macro it no longer fits what is recorded. */
const DRIFTING = `// Written by test/blocks/generate/cppModels.ts: a header of hand-written types that can drift from the record.
#pragma once

#include <cstdint>

namespace nav {

#ifdef DRIFTED_BASE
enum class Reason : std::uint32_t { None = 0, Lost = 700 };
#elif defined(DRIFTED_ENUM)
enum class Reason : std::uint16_t { None = 0, Lost = 701 };
#else
enum class Reason : std::uint16_t { None = 0, Lost = 700 };
#endif

struct State {
#ifdef DRIFTED_STRUCT
  float altitude;
#else
  double altitude;
#endif
};

}  // namespace nav
`;

/** The files of a case folder of test/cpp, or undefined for a case of somebody else. */
export function filesOf(name: string): Record<string, string> | undefined {
  const built = (p: Project, ids: string[]) => filesFor(p, [...new Set(p.blocks!.filter((b) => b.parent === undefined).map((b) => b.id))], ids);
  if (name === 'cases/block-function') return built(functionProgram(), [1, 2, 3].map(blockId));
  if (name === 'cases/block-class') return built(classProgram(), [1, 2, 3, 4].map(blockId));
  if (name === 'cases/block-forms') return built(formsProgram(), [...Object.values(BLOCK), blockId(1)]);
  // All that `blocks generate` would write below icd_blocks: the case has a BUILD.bazel of its own, and the tests have a `main` each.
  if (name === 'cases/block-calls') return Object.fromEntries(blockFiles(callingProgram(), { source: SOURCE, bazel: false }).files.filter((f) => f.path.startsWith('icd_blocks/')).map((f) => [f.path, f.text]));
  if (name === 'cases/block-handles') return filesFor(handlesProgram(), [blockId(1)], [1, 2, 3, 4, 5, 6, 7].map(blockId), true);
  // Hand code against the calls of a signature that has changed.
  if (name.startsWith('mustNotCompile/block-signature-')) return { ...filesFor(handlesProgram(), [blockId(1)], [1, 2, 3, 4, 5, 6, 7].map(blockId), true), 'queue/handle.hpp': '#pragma once\nnamespace queue {\nclass Handle {};\n}  // namespace queue\n' };
  if (name === 'cases/harness-function') return harnessFiles(functionHarness()).files;
  if (name === 'cases/harness-class') return harnessFiles(classHarness()).files;
  if (name.startsWith('mustNotCompile/block-')) return { ...built(refusedProgram(), [2, 3, 4].map(blockId)), 'types/nav.hpp': DRIFTING };
  return undefined;
}
