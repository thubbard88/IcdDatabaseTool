// @vitest-environment node
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { BlockPort, Project, SoftwareBlock } from '../../../src/core/model/types';
import { addPort, renamePort, setPort } from '../../../src/core/blocks/edit';
import { blockById, blockOfPort, portById } from '../../../src/core/blocks/find';
import { declaredNames, takenNames } from '../../../src/core/blocks/generatedNames';
import { headerOf } from '../../../src/core/blocks/generate/header';
import { runChecks } from '../../../src/core/checks';
import { filesFor } from './cppModels';
import { block, blockId, drawn, enumeration, in_, of, out, portId, program, signature, typeId } from './programs';

/**
 * The names that a port cannot have because the generated code has them (generatedNames.ts). The list is held against the
 * generated headers, and against the compiler: each name in it is refused, and each other one that the code uses is taken.
 */

const CXX = process.env.CXX || 'c++';
/** As in run.test.ts: on the build server a missing compiler must fail, not skip. */
const required = !!process.env.CI && process.platform !== 'win32';
const version = (() => { if (process.platform === 'win32') return undefined; try { return execFileSync(CXX, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return required ? '' : undefined; } })();

const call = signature([['count', of('int32'), 'in']]);
const [int, mode] = [() => of('int32'), () => of(typeId(1))];

/** Every kind of block with every kind of port, and in both parents all that a parent can declare. The port names are found nowhere else. */
function everyKind(): Project {
  const exec = { parent: blockId(1) };
  const mid = { parent: blockId(2) };
  const slow = { rateHz: 50 };
  return program([
    block(1, 'exec', 'parent', [in_('zz_root_in', int()), out('zz_root_out', mode(), { from: portId(2, 2) }), out('zz_root_call', undefined, { call }), in_('zz_root_provides', undefined, { call, calls: portId(2, 4) })], { rateHz: 100 }),
    block(2, 'mid', 'parent', [in_('zz_mid_in', int(), { from: portId(1, 1) }), out('zz_mid_out', mode(), { from: portId(3, 2) }), out('zz_mid_call', undefined, { call, calls: portId(1, 3) }), in_('zz_mid_provides', undefined, { call, calls: portId(4, 4) })], exec),
    block(3, 'plain', 'code', [in_('zz_plain_in', int(), { from: portId(2, 1) }), out('zz_plain_out', mode()), out('zz_plain_call', undefined, { call, calls: portId(2, 3) }), in_('back', int(), { from: portId(4, 2), delayed: true })], { ...mid, source: { form: 'function' } }),
    block(4, 'keeper', 'code', [in_('zz_keeper_in', mode(), { from: portId(3, 2), delayed: true }), out('zz_keeper_out', int()), out('zz_keeper_call', undefined, { call, calls: portId(2, 3) }), in_('zz_keeper_provides', undefined, { call })], { ...mid, source: { form: 'class' } }),
    block(5, 'deep', 'parent', [], mid),
    block(6, 'late', 'code', [], { ...mid, ...slow, source: { form: 'function' } }),
    drawn(block(7, 'modes', 'chart', [in_('zz_chart_in', int(), { from: portId(1, 1) }), out('zz_chart_out', int())], exec)),
    drawn(block(8, 'logic', 'logic', [in_('zz_logic_in', int(), { from: portId(1, 1) }), out('zz_logic_out', of('bool'))], exec)),
    block(9, 'reader', 'code', [in_('a', int(), { from: portId(1, 1), delayed: true }), in_('b', int(), { from: portId(7, 2), delayed: true }), in_('c', of('bool'), { from: portId(8, 2), delayed: true })], { ...exec, source: { form: 'function' } }),
    block(10, 'seldom', 'code', [], { ...exec, ...slow, source: { form: 'function' } }),
  ], [enumeration(1, 'Mode', 'uint8', [['Standby', '0']])]);
}
const p = everyKind();
const blocks = p.blocks!;
const files = filesFor(p, [blockId(1)], blocks.map((b) => b.id), true);
const ports = blocks.flatMap((b) => b.ports.filter((x) => x.name.startsWith('zz_')).map((x) => ({ b, x })));

/** What stands in the class itself: its structs, functions and members, without what is in the structs. */
function declaredIn(b: SoftwareBlock): string[] {
  const path = `icd_blocks/${[...(b.parent === blockId(2) ? ['exec', 'mid'] : b.parent ? ['exec'] : []), b.name].join('/')}.hpp`;
  const text = files[path].replace(/\/\*.*?\*\//gs, '').replace(/\/\/.*/g, '');
  const body = /\nclass Block[^{]*\{\n(.*)\n\};/s.exec(text)![1].replace(/(struct \w+) \{(\};|.*?\n  \};)/gs, '$1');
  const names = body.split('\n').flatMap((line) => /struct (\w+)/.exec(line)?.[1] ?? /(\w+|operator=)\(/.exec(line)?.[1] ?? /(\w+)(\{\})?;/.exec(line)?.[1] ?? []);
  // The class itself, and not the port tag or a call from outside.
  return [...new Set(['Block', ...names])].filter((n) => !/^(Ports_|zz_|operator=)/.test(n)).sort();
}

describe('the list of the names that the generated class declares', () => {
  it.each(blocks.filter((b) => !['deep', 'late', 'reader', 'seldom'].includes(b.name)).map((b) => [b.name, b] as const))('is what stands in the header: %s', (_, b) => {
    expect(declaredIn(b)).toEqual([...declaredNames(b)].sort());
  });
});

/** All names that some generated class declares, and others that stand in the code. */
const NAMES = [...new Set([...blocks.flatMap((b) => declaredNames(b)), 'in', 'out', 'parts', 'types', 'calls', 'std', 'icd_blocks', 'icd_detail', 'exec', 'keeper', 'count', 'Mode', 'Standby', 'Call_Block'])];

/** Hand code for the two code blocks with ports. It names all that the block header gives it. */
const HAND = (() => {
  const tag = (file: string) => /struct (Ports_\w+)/.exec(files[file])![1];
  return `
void icd_blocks::exec::mid::plain::Block::step(const In& in, const Out& out, ${tag('icd_blocks/exec/mid/plain.hpp')}) {
  out.zz_plain_out = in.zz_plain_in + in.back > 0 ? icd_blocks::types::Mode::Standby : icd_blocks::types::Mode{};
  in.zz_plain_call.zz_root_call(1);
}
class icd_blocks_Keeper final : public icd_blocks::exec::mid::keeper::Block, public icd_blocks::exec::mid::keeper::calls::Call_zz_keeper_provides {
 public:
  void init() override;
  void step(const In& in, const Out& out, ${tag('icd_blocks/exec/mid/keeper.hpp')}) override;
  void zz_keeper_provides(const std::int32_t& count) override;
  void swap(const Block& other);
};
void icd_blocks_Keeper::init() {}
void icd_blocks_Keeper::step(const In& in, const Out& out, ${tag('icd_blocks/exec/mid/keeper.hpp')}) {
  out.zz_keeper_out = static_cast<std::int32_t>(in.zz_keeper_in);
  in.zz_keeper_call.zz_root_call(2);
}
void icd_blocks_Keeper::zz_keeper_provides(const std::int32_t& count) { static_cast<void>(count); }
void icd_blocks_Keeper::swap(const Block& other) { static_cast<void>(other); }
`;
})();

/** The whole program as one text, each header once and before its first use. */
const WHOLE = (() => {
  const done = new Set<string>();
  const put = (file: string): string => {
    if (done.has(file)) return '';
    done.add(file);
    return files[file].split('\n').map((line) => {
      const other = /^#include "(.*)"/.exec(line)?.[1];
      return other ? put(other) : line.startsWith('#') ? '' : line;
    }).join('\n');
  };
  return Object.keys(files).filter((f) => f.endsWith('.cpp') || f.endsWith('.hpp')).sort().map(put).join('\n') + HAND;
})();

/** The programs in which one port has one name, as one file: each in a namespace of its own and with its number as file name. */
const joined = (all: { x: BlockPort; name: string }[]): string => ['#include <array>', '#include <cstddef>', '#include <cstdint>', '#include <type_traits>',
  ...all.map(({ x, name }, i) => `#line 1 "program${i}."\n${WHOLE.replaceAll(/\bicd_blocks(?=\b|_Keeper)/g, `program_${i}`).replaceAll(new RegExp(`${x.name}\\b`, 'g'), name)}`)].join('\n');

/** The numbers of the programs that the compiler refuses. */
async function refused(all: { x: BlockPort; name: string }[]): Promise<Set<number>> {
  const at = mkdtempSync(join(tmpdir(), 'icd-port-names-'));
  try {
    writeFileSync(join(at, 'all.cpp'), joined(all));
    const flags = ['-std=c++17', '-Wall', '-Wextra', '-pedantic', '-Werror', '-fsyntax-only', ...(/clang/i.test(version!) ? ['-ferror-limit=0', '-Wno-unused-private-field'] : ['-fmax-errors=0'])];
    const said = await promisify(execFile)(CXX, [...flags, join(at, 'all.cpp')], { maxBuffer: 1 << 28 }).then(() => '', (error: { stderr?: string }) => error.stderr || String(error));
    const found = new Set([...said.matchAll(/program(\d+)\.:\d+:\d+: (?:fatal )?error/g)].map((m) => Number(m[1])));
    if (said && !found.size) throw new Error(said.slice(0, 2000));
    return found;
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

describe.skipIf(version === undefined)('the names that a port cannot have', () => {
  const text = ({ x, name }: { x: BlockPort; name: string }) => `${x.name} as ${name}`;

  it('are each refused by the compiler, and no other name that the code uses is', { timeout: 300_000 }, async () => {
    // No call port is named init or step (section 6), also where the code would compile.
    const all = ports.flatMap(({ b, x }) => NAMES.filter((name) => !(x.call && (name === 'init' || name === 'step'))).map((name) => ({ x, name, taken: takenNames(b, x).includes(name) })));
    const found = await refused(all);
    expect(all.filter((_, i) => found.has(i)).map(text)).toEqual(all.filter((a) => a.taken).map(text));
    expect(found.size).toBe(16);
  });
});

describe('a name that the generated code has', () => {
  const cases = ports.flatMap(({ b, x }) => [...new Set([...takenNames(b, x), 'NAN', ...(x.call ? ['htonl'] : [])])].map((name) => ({ b, x, name })));
  const named = (id: string, name: string): Project => ({ ...p, blocks: blocks.map((b) => (b.id === blockOfPort(id) ? { ...b, ports: b.ports.map((x) => (x.id === id ? { ...x, name } : x)) } : b)) });

  it('is refused by the edits, and one finding of a project that has it, which is not generated', () => {
    expect(cases.length).toBeGreaterThan(35);
    for (const { b, x, name } of cases) {
      const where = `${x.name} as ${name}`;
      expect([where, renamePort(p, x.id, name)]).toEqual([where, { refused: expect.stringContaining(name) }]);
      expect([where, addPort(p, b.id, { name, direction: x.direction, ...(x.call ? { call } : { type: x.type }) })]).toEqual([where, { refused: expect.stringContaining(name) }]);
      const q = named(x.id, name);
      expect([where, runChecks(q).findings.filter((f) => f.rule === 'block-name').map((f) => f.item)]).toEqual([where, [`${b.name}.${name}`]]);
      expect([where, headerOf(q, b.id, 'a test')]).toEqual([where, { leftOut: expect.stringContaining(name) }]);
    }
  });

  it('is refused when the port becomes a call port', () => {
    const q = addPort(p, blockId(4), { name: 'Block', direction: 'in', type: int() }) as { project: Project; id: string };
    expect(portById(q.project, q.id)!.name).toBe('Block');
    expect(setPort(q.project, q.id, { type: undefined, call })).toHaveProperty('refused');
    const bare = setPort(q.project, q.id, { type: undefined }) as { project: Project };
    expect(setPort(bare.project, q.id, { call })).toEqual({ refused: expect.stringContaining('Rename port Block first.') });
  });

  it('is free for a port with a value and for one that calls, which are members of a struct', () => {
    for (const [port, name] of [[portId(3, 1), 'in'], [portId(3, 1), 'In'], [portId(3, 2), 'Signals'], [portId(3, 3), 'Block'], [portId(1, 1), 'Last']]) {
      expect(renamePort(p, port, name)).toHaveProperty('project');
      const q = named(port, name);
      expect(runChecks(q).findings.filter((f) => f.rule === 'block-name')).toEqual([]);
      expect(headerOf(q, blockById(q, blockOfPort(port)!)!.id, 'a test')).toHaveProperty('text');
    }
  });
});
