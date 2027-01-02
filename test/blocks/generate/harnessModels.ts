import type { Project } from '../../../src/core/model/types';
import { harnessOf, harnessSupport } from '../../../src/core/blocks/generate/harness';
import { headerOf } from '../../../src/core/blocks/generate/header';
import { typesHeader } from '../../../src/core/blocks/generate/types';
import { blockPath } from '../../../src/core/blocks/find';
import { block, blockId, enumeration, in_, of, opaque, out, portId, program, signature, struct, typeId } from './programs';

/**
 * The programs whose test harnesses are compiled and run in test/cpp (#437). scripts/blockCpp.mjs writes their files. The
 * program of a case is the harness of one block, as main.cpp. The files of cases and make.hpp in the case folder are written
 * by hand, as a team writes them.
 */

const SOURCE = 'working copy on baseline B1';

/** A function block with floats, whole numbers, an array, a struct, an enumeration and an opaque type at its ports. */
export function functionHarness(): Project {
  const [mode, result, handle] = [1, 2, 3].map(typeId);
  const types = [
    enumeration(1, 'Mode', 'uint8', [['Standby', '0'], ['Active', '1']]),
    struct(2, 'Level', [['metres', of('float', { unit: 'm' })], ['count', of('uint8')], ['mode', of(mode)]]),
    opaque(3, 'Handle', 'const void*'),
  ];
  const scale = block(2, 'scale', 'code', [
    in_('value', of('float', { unit: 'm' }), { from: portId(1, 1) }),
    in_('gain', of('double'), { from: portId(1, 2) }),
    in_('offsets', of('int16', { length: 3 }), { from: portId(1, 3) }),
    in_('mode', of(mode), { from: portId(1, 4) }),
    in_('handle', of(handle), { optional: true }),
    out('level', of(result)),
    out('shifted', of('int16', { length: 3 })),
    out('ratio', of('double')),
    out('active', of('bool')),
    out('same_handle', of(handle)),
  ], {
    parent: blockId(1),
    source: { form: 'function' },
    lowLevel: [{ id: 'LLR-1', title: 'Scale the value by "gain" & <limit> ??/' }, { id: 'LLR-2' }, { id: 'LLR 3/a', title: 'Nothing is checked yet' }],
  });
  const root = block(1, 'exec', 'parent', [in_('value', of('float', { unit: 'm' })), in_('gain', of('double'), { initial: '1' }), in_('offsets', of('int16', { length: 3 })), in_('mode', of(mode))]);
  return program([root, scale], types);
}

/** A class block that keeps a count, and reads its step through a call. It has its rate from its parent. */
export function classHarness(): Project {
  const read = signature([], of('int32'));
  const counter = block(2, 'counter', 'code', [
    in_('enable', of('bool'), { from: portId(1, 2) }),
    out('total', of('int32'), { initial: '0' }),
    out('steps', of('uint32')),
    out('read_step', undefined, { call: read, calls: portId(1, 1) }),
  ], { parent: blockId(1), source: { form: 'class', symbol: 'demo::Counter' }, lowLevel: [{ id: 'LLR-7', title: 'Add the step while enabled' }] });
  return program([block(1, 'exec', 'parent', [out('read_step', undefined, { call: read }), in_('enable', of('bool'))], { rateHz: 8 }), counter]);
}

/** The generated files of the case of one block. `written`: the files that are written once, which the case has by hand. */
export function harnessFiles(p: Project, id = blockId(2)): { files: Record<string, string>; written: Record<string, string> } {
  const path = blockPath(p, id).join('/');
  const header = headerOf(p, id, SOURCE);
  const harness = harnessOf(p, id, SOURCE);
  if ('leftOut' in header) throw new Error(header.leftOut);
  if ('leftOut' in harness) throw new Error(harness.leftOut);
  const roots = p.blocks!.filter((b) => b.parent === undefined).map((b) => b.id);
  const support = harnessSupport(SOURCE);
  // The calls.hpp of a block above, which the header of the block includes.
  const calls = Object.fromEntries(roots.flatMap((root) => {
    const made = headerOf(p, root, SOURCE);
    return 'calls' in made && made.calls ? [[`icd_blocks/${blockPath(p, root).join('/')}/calls.hpp`, made.calls]] : [];
  }));
  return {
    files: {
      'icd_blocks/types.hpp': typesHeader(p, roots, SOURCE).text,
      [`icd_blocks/${path}.hpp`]: header.text,
      ...(header.calls && { [`icd_blocks/${path}/calls.hpp`]: header.calls }),
      ...calls,
      [support.path]: support.text,
      ...Object.fromEntries(harness.files.map((f) => [f.path.endsWith('.cpp') ? 'main.cpp' : f.path, f.text])),
    },
    written: Object.fromEntries(harness.once.map((f) => [f.path, f.text])),
  };
}
