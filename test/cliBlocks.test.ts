// @vitest-environment node
import * as fs from 'node:fs/promises';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { GeneratedFolder } from '../src/storage/generatedFiles';
import { run } from '../src/cli/run';
import { EXIT } from '../src/cli/result';
import { candidateOf, release } from '../src/core/baselines';
import { blockFiles, compareFiles, readManifest } from '../src/core/blocks/generate/files';
import { runChecks } from '../src/core/checks';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { sha256 } from '../src/core/sha256';
import type { Project, SoftwareBlock } from '../src/core/model/types';
import { block, blockId, drawn, in_, of, opaque, out, portId, program, signature, typeId } from './blocks/generate/programs';
import { folderOf, held, link, put, scratch } from './cliFolder';
import { releasable } from './releaseFixture';

// As it is, but a test can let one call fail.
vi.mock('node:fs/promises', { spy: true });

/* Issue #435: `blocks generate` writes the generated code, and with --check says how a folder differs from it. */

/** A root with a function block, a class block that provides a call, a chart, and a type that exists already. */
function model(change: (blocks: SoftwareBlock[]) => SoftwareBlock[] = (b) => b): Project {
  const count = signature([['count', of('int32'), 'in']]);
  // A parameter has an ID of its port.
  const call = (port: string) => ({ ...count, parameters: count.parameters.map((a) => ({ ...a, id: `${port}-A100000` })) });
  const blocks = [
    block(1, 'exec', 'parent', [in_('value', of('int32')), out('result', of('int32'), { from: portId(2, 2) })], { rateHz: 100 }),
    block(2, 'scale', 'code', [in_('value', of('int32'), { from: portId(1, 1) }), out('scaled', of('int32')), in_('queue', of(typeId(1)), { optional: true }), out('beep', undefined, { call: call(portId(2, 4)), calls: portId(3, 1) })], { parent: blockId(1), source: { form: 'function', target: '//src:scale' } }),
    block(3, 'horn', 'code', [in_('beep', undefined, { call: call(portId(3, 1)) })], { parent: blockId(1), source: { form: 'class' } }),
    drawn(block(4, 'modes', 'chart', [out('mode', of('int32'))], { parent: blockId(1) })),
    drawn(block(5, 'watch', 'logic', [out('high', of('bool'))], { parent: blockId(1) })),
  ];
  return program(change(blocks), [opaque(1, 'Handle', 'queue::Handle', { header: 'queue/handle.hpp', target: '//src/queue:handle', initial: 'queue::Handle{0}' })]);
}
const wider = (blocks: SoftwareBlock[]) => blocks.map((b) => (b.name === 'scale' ? { ...b, ports: b.ports.map((x) => (x.name === 'value' || x.name === 'scaled' ? { ...x, type: of('int32', { unit: 'm' }) } : x)) } : b.name === 'exec' ? { ...b, ports: b.ports.map((x) => (x.type ? { ...x, type: of('int32', { unit: 'm' }) } : x)) } : b)) as SoftwareBlock[];

const FILES = [
  'BUILD.bazel', 'generated.json', 'icd_blocks/exec.cpp', 'icd_blocks/exec.hpp', 'icd_blocks/exec/horn.hpp', 'icd_blocks/exec/horn/calls.hpp',
  'icd_blocks/exec/modes.cpp', 'icd_blocks/exec/modes.hpp', 'icd_blocks/exec/scale.hpp',
  'icd_blocks/exec/watch.cpp', 'icd_blocks/exec/watch.hpp', 'icd_blocks/types.hpp', 'icd_blocks_test/harness.hpp',
  ...['exec', 'exec/horn', 'exec/scale'].map((b) => `icd_blocks_test/${b}_make_example.hpp`),
  ...['exec', 'exec/horn', 'exec/modes', 'exec/scale', 'exec/watch'].flatMap((b) => [`icd_blocks_test/${b}_test.cpp`, `icd_blocks_test/${b}_test.hpp`]),
].sort();
/** What only the team writes: the object of the class block, a stand-in for the call, and the Parts of the parent. */
const WAITING = ['exec', 'exec/horn', 'exec/scale'];
const HAND = WAITING.map((b) => `icd_blocks_cases/${b}/make.hpp`).sort();

const generate = async (folder: string, outFolder: string, ...more: string[]) => {
  const r = await run(['blocks', 'generate', folder, '--out', outFolder, ...more, '--json']);
  return { code: r.code, said: JSON.parse(r.stdout) };
};
const states = (said: { differences: { path: string; state: string }[] }) => said.differences.map((d) => `${d.state}: ${d.path}`);
const text = (folder: string, name: string) => readFileSync(join(folder, name), 'utf8');
const files = (folder: string) => Object.keys(held(folder)).filter((k) => k.endsWith(':')).map((k) => k.slice(0, -1)).sort();
/** The files and what is in them, without the times. */
const contents = (folder: string) => Object.fromEntries(Object.entries(held(folder)).filter(([k]) => k.endsWith(':')));

describe('blocks generate', () => {
  it('writes the files, and a second run changes none, not even its time', async () => {
    const [project, to] = [folderOf(model()), join(scratch(), 'gen')];
    const first = await generate(project, to);
    expect(first.said.leftOut).toEqual([]);
    expect(first.code).toBe(EXIT.ok);
    expect(files(to)).toEqual(FILES);
    const list = JSON.parse(text(to, 'generated.json'));
    expect(list).toMatchObject({ formatVersion: 1, source: 'working copy on baseline 2.3', roots: [blockId(1)], once: HAND, leftOut: [] });
    expect(list.workbench).toMatch(/^\d+\.\d+\.\d+/);
    expect(list.files).toEqual(FILES.filter((f) => f !== 'generated.json').map((path) => ({ path, sha256: sha256(text(to, path)) })));
    for (const name of files(to)) expect(text(to, name)).not.toContain('\r');
    const before = held(to);
    for (const name of files(to)) utimesSync(join(to, name), 1000, 1000);
    const old = held(to);
    expect((await generate(project, to)).said).toMatchObject({ written: [], removed: [] });
    expect(held(to)).toEqual(old);
    expect(Object.keys(old)).toEqual(Object.keys(before));
    expect((await generate(project, to, '--check')).code).toBe(EXIT.ok);
  });

  it('--check names each file that differs after a port changed, and writes nothing', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    const before = held(to);
    const changed = folderOf(model(wider));
    const checked = await generate(changed, to, '--check');
    expect(checked.code).toBe(EXIT.stale);
    expect(checked.said.outcome).toBe('not the same');
    expect(states(checked.said)).toEqual(expect.arrayContaining(['different: generated.json', 'different: icd_blocks/exec.hpp', 'different: icd_blocks/exec/scale.hpp']));
    expect(checked.said).not.toHaveProperty('written');
    expect(held(to)).toEqual(before);
    expect((await generate(changed, to)).code).toBe(EXIT.ok);
    expect((await generate(changed, to, '--check')).code).toBe(EXIT.ok);
    const missing = await generate(changed, join(scratch(), 'none'), '--check');
    expect(states(missing.said)).toEqual(FILES.map((f) => `missing: ${f}`));
  });

  it('names each block whose test runs nothing yet at every run, and only --fail-on not-tested makes that a failure', async () => {
    const [project, to] = [folderOf(model()), scratch()];
    const go = async (...more: string[]) => { const r = await run(['blocks', 'generate', project, '--out', to, ...more]); return { code: r.code, out: r.stdout }; };
    const names = WAITING.map((b) => `${b}: not written yet. Copy icd_blocks_test/${b}_make_example.hpp to icd_blocks_cases/${b}/make.hpp, and write there what it shows.`);
    for (const more of [[], [], ['--check']]) {
      const r = await go(...more);
      expect(r.code).toBe(EXIT.ok);
      expect(r.out).toContain('Not tested. The test of these blocks runs nothing yet:');
      for (const line of names) expect(r.out).toContain(line);
    }
    for (const more of [[], ['--check']]) expect((await go(...more, '--fail-on', 'left-out,not-tested')).code).toBe(EXIT.unassessed);
    // What differs comes first.
    put(to, { 'icd_blocks/exec.cpp': '// mine\n' });
    expect((await go('--check', '--fail-on', 'not-tested')).code).toBe(EXIT.stale);
    await go();
    const said = JSON.parse((await go('--check', '--json')).out);
    expect(said).toMatchObject({ outcome: 'ok', failOn: ['left-out'], tests: true });
    expect(said.notTested.map((x: { block: string }) => x.block).sort()).toEqual([1, 2, 3].map(blockId));
    for (const at of HAND) put(to, { [at]: '// mine\n' });
    // The files of the workbench are the same before and after the team writes its own, so nothing has to be generated again.
    const done = await go('--check', '--fail-on', 'left-out,not-tested');
    expect(done.code).toBe(EXIT.ok);
    expect(done.out).not.toContain('Not tested');
  });

  it('never writes a make.hpp, nor changes or removes one, whatever becomes of its block', async () => {
    const to = scratch();
    const mine = (b: string) => `icd_blocks_cases/${b}/make.hpp`;
    const at = (b: string, change: (x: SoftwareBlock) => SoftwareBlock) => model((all) => all.map((x) => (x.name === b ? change(x) : x)));
    // It is there before the first run, and the folder is not ours yet.
    put(to, { [mine('exec/scale')]: '// scale, mine\n' });
    expect((await generate(folderOf(model()), to)).code).toBe(EXIT.usage);
    expect((await generate(folderOf(model()), to, '--into-existing')).code).toBe(EXIT.ok);
    put(to, { [mine('exec/horn')]: '// horn, mine\n' });
    const scale = { [mine('exec/scale')]: '// scale, mine\n', [mine('exec/horn')]: '// horn, mine\n' };
    const there = () => Object.fromEntries(files(to).filter((f) => f.startsWith('icd_blocks_cases/')).map((f) => [f, text(to, f)]));
    for (const p of [
      at('horn', (x) => ({ ...x, name: 'siren' })), model(), at('horn', (x) => ({ ...x, name: 'Horn' })), model(),
      at('scale', (x) => drawn({ ...x, kind: 'logic', source: undefined, ports: x.ports.filter((y) => !y.call && !y.optional) })), model(),
      { ...model(), blockSettings: { tests: false as const } }, model(),
    ]) {
      const r = await generate(folderOf(p), to, '--into-existing');
      expect([EXIT.ok, EXIT.failing]).toContain(r.code);
      expect(there()).toEqual(scale);
    }
    // With the list of the files lost, as after a merge.
    rmSync(join(to, 'generated.json'));
    for (const f of files(to)) if (!f.startsWith('icd_blocks_cases/')) rmSync(join(to, f));
    expect((await generate(folderOf(model()), to, '--into-existing')).code).toBe(EXIT.ok);
    expect(there()).toEqual(scale);
  });

  it('leaves the test programs out with --no-tests or by the settings, says so each time, and keeps what the team wrote', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    put(to, { [HAND[0]]: '// For block x. Mine.\n' });
    const project = folderOf({ ...model(), blockSettings: { tests: false } });
    for (const [folder, more, why] of [[folderOf(model()), ['--no-tests'], 'the test programs are left out.'], [project, [], 'the test programs are left out by the settings of the project.']] as const) {
      const r = await run(['blocks', 'generate', folder, '--out', to, ...more]);
      expect(r.code).toBe(EXIT.ok);
      expect(r.stdout).toContain(`No block is tested: ${why}`);
      expect(files(to)).toEqual([...FILES.filter((f) => !f.startsWith('icd_blocks_test/')), HAND[0]].sort());
      expect(text(to, HAND[0])).toBe('// For block x. Mine.\n');
      const again = await run(['blocks', 'generate', folder, '--out', to, '--check', ...more]);
      expect(again.code).toBe(EXIT.ok);
      expect(again.stdout).toContain('No block is tested');
      // Who asks that all is tested is not told that it is.
      expect((await run(['blocks', 'generate', folder, '--out', to, '--check', ...more, '--fail-on', 'not-tested'])).code).toBe(EXIT.unassessed);
    }
    await generate(folderOf(model()), to);
    expect(files(to)).toEqual([...FILES, HAND[0]].sort());
    expect(text(to, HAND[0])).toBe('// For block x. Mine.\n');
  });

  it('writes the visibility of the settings, and writes nothing with one that is no list of labels', async () => {
    const to = scratch();
    await generate(folderOf({ ...model(), blockSettings: { bazelVisibility: ['//src/app:__pkg__'] } }), to);
    expect(text(to, 'BUILD.bazel')).toContain('default_visibility = ["//src/app:__pkg__"]');
    const before = held(to);
    const bad = folderOf({ ...model(), blockSettings: { bazelVisibility: ['x"]) evil('] } });
    for (const more of [[], ['--check']]) expect((await run(['blocks', 'generate', bad, '--out', to, ...more])).code).toBe(EXIT.invalid);
    expect(held(to)).toEqual(before);
    expect((await run(['blocks', 'generate', bad, '--out', scratch(), '--no-bazel'])).code).toBe(EXIT.ok);
  });

  it('--check names a file that was changed by hand, and only a run without it writes it again, and says so', async () => {
    const [project, to] = [folderOf(model()), scratch()];
    await generate(project, to);
    put(to, { 'icd_blocks/exec.cpp': `${text(to, 'icd_blocks/exec.cpp')}// mine\n` });
    const checked = await generate(project, to, '--check');
    expect(checked.code).toBe(EXIT.stale);
    expect(checked.said.differences).toEqual([{ path: 'icd_blocks/exec.cpp', state: 'different', byHand: true }]);
    expect(text(to, 'icd_blocks/exec.cpp')).toContain('// mine');
    const spoken = await run(['blocks', 'generate', project, '--out', to]);
    expect(spoken.stdout).toContain('icd_blocks/exec.cpp: written, it had been changed by hand');
    expect(text(to, 'icd_blocks/exec.cpp')).not.toContain('// mine');
  });

  it('takes two characters at the end of a line, as a checkout on Windows gives them, as the same', async () => {
    const [project, to] = [folderOf(model()), scratch()];
    await generate(project, to);
    for (const name of files(to)) put(to, { [name]: text(to, name).replaceAll('\n', '\r\n') });
    expect((await generate(project, to, '--check')).code).toBe(EXIT.ok);
    const before = held(to);
    await generate(project, to);
    expect(held(to)).toEqual(before);
  });

  it('refuses a folder with other files, and never writes over one of them', async () => {
    const [project, to] = [folderOf(model()), put(scratch(), { 'notes.txt': 'mine' })];
    const refused = await generate(project, to);
    expect(refused.code).toBe(EXIT.usage);
    expect(refused.said.error).toContain('holds files and no generated.json');
    expect(files(to)).toEqual(['notes.txt']);
    expect((await generate(project, to, '--into-existing')).code).toBe(EXIT.ok);
    expect(text(to, 'notes.txt')).toBe('mine');

    const taken = put(scratch(), { 'icd_blocks/exec.hpp': 'mine' });
    const no = await generate(project, taken, '--into-existing');
    expect(no.code).toBe(EXIT.usage);
    expect(no.said.error).toContain('did not make, where it would write: icd_blocks/exec.hpp');
    expect(files(taken)).toEqual(['icd_blocks/exec.hpp']);
  });

  it('refuses a folder with the files of another project', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    const other = program([block(9, 'other', 'parent', []), block(10, 'one', 'code', [out('a', of('int32'))], { parent: blockId(9), source: { form: 'function' } })]);
    const before = held(to);
    const refused = await generate(folderOf(other), to);
    expect(refused.code).toBe(EXIT.usage);
    expect(refused.said.error).toContain('another project');
    expect(held(to)).toEqual(before);
    // A project without blocks is another one too. It would take every file away.
    for (const more of [[], ['--check']]) expect((await generate(folderOf(program([])), to, ...more)).code).toBe(EXIT.usage);
    expect(held(to)).toEqual(before);
  });

  it('takes away what is no longer generated, and leaves and names what was changed by hand', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    put(to, { 'icd_blocks/exec/modes.cpp': '// mine\n' });
    const without = folderOf(model((b) => b.filter((x) => x.name !== 'modes')));
    const checked = await generate(without, to, '--check');
    expect(states(checked.said)).toEqual(expect.arrayContaining(['no longer generated: icd_blocks/exec/modes.cpp', 'no longer generated: icd_blocks/exec/modes.hpp']));
    const made = await generate(without, to);
    expect(made.said).toMatchObject({ removed: ['icd_blocks/exec/modes.hpp', 'icd_blocks_test/exec/modes_test.cpp', 'icd_blocks_test/exec/modes_test.hpp'], kept: ['icd_blocks/exec/modes.cpp'] });
    expect(text(to, 'icd_blocks/exec/modes.cpp')).toBe('// mine\n');
    // It is named until it is gone.
    const again = await generate(without, to, '--check');
    expect(states(again.said)).toEqual(['no longer generated: icd_blocks/exec/modes.cpp']);
    rmSync(join(to, 'icd_blocks/exec/modes.cpp'));
    await generate(without, to);
    expect((await generate(without, to, '--check')).code).toBe(EXIT.ok);
  });

  it('renames a block that differs only in case, and removes a folder that it empties', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    const mine = 'icd_blocks_cases/exec/horn/make.hpp';
    put(to, { [mine]: text(to, 'icd_blocks_test/exec/horn_make_example.hpp') });
    const renamed = model((b) => b.map((x) => (x.name === 'horn' ? { ...x, name: 'Horn' } : x)));
    const project = folderOf(renamed);
    expect((await generate(project, to)).code).toBe(EXIT.ok);
    expect(files(to)).toContain('icd_blocks/exec/Horn/calls.hpp');
    // The file of the team stays where it was: it is never removed.
    expect(files(to).filter((f) => f.includes('horn') && !f.startsWith('icd_blocks_cases/'))).toEqual([]);
    // Where case makes two files of it, the old one is not used any more.
    const one = existsSync(join(to, 'icd_blocks_cases/EXEC'));
    expect(states((await generate(project, to, '--check')).said)).toEqual(one ? [] : [`no longer used: ${mine}`]);
  });

  it('names the cases of a block that was renamed, in a run and in --check, which fails until they are gone', async () => {
    const owns = (name: string) => folderOf(model((b) => b.map((x) => (x.name === 'scale' ? { ...x, name, lowLevel: [{ id: 'LLR-1' }] } : x))));
    const to = scratch();
    await generate(owns('scale'), to);
    const old = 'icd_blocks_cases/exec/scale/LLR-1.hpp';
    put(to, { [old]: `${text(to, old)}// my cases\n`, 'icd_blocks_cases/exec/scale/mine.hpp': '// a helper\n', 'icd_blocks_cases/exec/scale/make.hpp': text(to, 'icd_blocks_test/exec/scale_make_example.hpp') });
    const renamed = owns('gain');
    const line = `no longer used: ${old}. It was for block ${blockId(2)}, which is now exec/gain. No test includes it, so nothing in it is run. Move what you need to icd_blocks_cases/exec/gain/LLR-1.hpp, and remove this file.`;
    expect((await run(['blocks', 'generate', renamed, '--out', to])).stdout).toContain(line);
    expect(text(to, old)).toContain('// my cases');
    const checked = await run(['blocks', 'generate', renamed, '--out', to, '--check']);
    expect(checked.code).toBe(EXIT.stale);
    expect(checked.stdout).toContain(line);
    // A run would not help here.
    expect(checked.stdout).not.toContain('Run the command without --check');
    expect((await generate(renamed, to, '--check')).said.differences.map((d: { path: string }) => d.path)).toEqual([old, 'icd_blocks_cases/exec/scale/make.hpp']);
    rmSync(join(to, old));
    rmSync(join(to, 'icd_blocks_cases/exec/scale/make.hpp'));
    await generate(renamed, to);
    expect((await generate(renamed, to, '--check')).code).toBe(EXIT.ok);
    expect(files(to)).toContain('icd_blocks_cases/exec/scale/mine.hpp');
  });

  it('writes over a file that was changed by hand when its block is renamed only in case, and says so', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    put(to, { 'icd_blocks/exec/horn.hpp': '// mine\n' });
    // Where case makes two files of it, the one of the old name stays.
    const one = existsSync(join(to, 'icd_blocks/exec/HORN.hpp'));
    const project = folderOf(model((b) => b.map((x) => (x.name === 'horn' ? { ...x, name: 'Horn' } : x))));
    const { said } = await generate(project, to);
    expect(said.differences.find((d: { path: string }) => d.path === 'icd_blocks/exec/Horn.hpp')).toMatchObject({ byHand: one });
    expect(said.kept).toEqual(one ? [] : ['icd_blocks/exec/horn.hpp']);
    expect((await generate(project, to, '--check')).code).toBe(one ? EXIT.ok : EXIT.stale);
  });

  it('leaves out a block with an error and its parents, headers too, and fails', async () => {
    const broken = folderOf(model((b) => b.map((x) => (x.name === 'modes' ? { ...x, chart: { states: [], transitions: [] } } : x))));
    const to = scratch();
    const made = await generate(broken, to);
    expect(made.code).toBe(EXIT.failing);
    expect(made.said.leftOut.map((x: { name: string }) => x.name)).toEqual(['exec', 'exec/modes']);
    expect(files(to)).not.toContain('icd_blocks/exec/modes.hpp');
    expect(files(to)).not.toContain('icd_blocks/exec.hpp');
    expect(files(to)).toContain('icd_blocks/exec/scale.hpp');
    // Bazel names this file when it misses :exec.
    for (const x of made.said.leftOut) expect(text(to, 'BUILD.bazel')).toContain(`\n# ${x.reason}\n`);
    expect(JSON.parse(text(to, 'generated.json')).leftOut.map((x: { block: string }) => x.block)).toEqual([blockId(1), blockId(4)]);
    expect((await generate(broken, to, '--check', '--fail-on', 'none')).code).toBe(EXIT.ok);
  });

  it('does not say that a project has no blocks when all of them are left out', async () => {
    const said = (await run(['blocks', 'generate', folderOf(program([block(1, 'exec', 'parent', [in_('int', of('int32'))], { rateHz: 100 })])), '--out', join(scratch(), 'gen')]));
    expect(said.code).toBe(EXIT.failing);
    expect(said.stdout).toContain('No file can be generated.');
    expect(said.stdout).not.toContain('has no blocks');
  });

  it('writes no file of a program that only the generator refuses, says why, and Checks says it too', async () => {
    const call = signature([['count', of('int32'), 'in']]);
    const provider = (n: number, name: string, port: string) =>
      block(n, name, 'code', [in_(port, undefined, { call: { ...call, parameters: [] } })], { parent: blockId(11), source: { form: 'class' } });
    // A second program, whose two entries of Parts would meet. The other one is written as before.
    const both = model((b) => [...b, block(11, 'other', 'parent', [], { rateHz: 100 }), provider(12, 'a', 'b_c'), provider(13, 'a_b', 'c')]);
    const to = scratch();
    const made = await generate(folderOf(both), to);
    expect(made.code).toBe(EXIT.failing);
    const sentence = 'Two entries of Parts would have the name a_b_c. Give a block or a call port another name.';
    expect(made.said.leftOut[0]).toEqual({ block: blockId(11), name: 'other', reason: `Block other is not generated. ${sentence}` });
    expect(made.said.leftOut.map((x: { name: string }) => x.name)).toEqual(['other', 'other/a', 'other/a_b']);
    expect(made.said.leftOut[1].reason).toBe('Block other/a is not written: no file of its program is, as other cannot be generated.');
    expect(files(to).filter((f) => f.includes('other'))).toEqual([]);
    expect(files(to)).toContain('icd_blocks/exec.cpp');
    expect(runChecks(both).findings.filter((f) => f.rule === 'block-code')).toMatchObject([{ item: 'other', level: 'Error', text: `Block other is not generated. ${sentence}` }]);
    expect(runChecks(model()).findings.filter((f) => f.rule === 'block-code')).toEqual([]);
  });

  it('says in Checks why a header cannot be written, and nothing that only follows from an error', () => {
    const codes = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'block-code').map((f) => f.text);
    // No source at all is only a warning, but then the block is no class.
    expect(codes(model((b) => b.map((x) => (x.name === 'horn' ? { ...x, source: undefined } : x))))).toEqual(['Block exec/horn is not generated. Only a class block can provide a call, such as beep.']);
    // `inner` gets a value that goes round in a circle outside it. That is said once, by block-loop.
    const round = program([
      block(1, 'exec', 'parent', [], { rateHz: 100 }),
      block(2, 'inner', 'parent', [in_('a', of('int32'), { from: portId(3, 2) }), out('b', of('int32'), { from: portId(2, 1) })], { parent: blockId(1) }),
      block(3, 'other', 'parent', [in_('a', of('int32'), { from: portId(2, 2) }), out('b', of('int32'), { from: portId(3, 1) })], { parent: blockId(1) }),
      block(4, 'leaf', 'code', [in_('a', of('int32'), { from: portId(2, 1) })], { parent: blockId(2), source: { form: 'function' } }),
    ]);
    expect(runChecks(round).findings.map((f) => f.rule)).toContain('block-loop');
    expect(codes(round)).toEqual([]);
  });

  it('writes BUILD.bazel unless it is not wanted', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    const build = text(to, 'BUILD.bazel');
    expect(build).toContain('name = "exec",\n    srcs = ["icd_blocks/exec.cpp"],\n    hdrs = ["icd_blocks/exec.hpp"],\n    includes = ["."],\n    deps = ["//src:scale", ":exec/horn", ":exec/horn/calls", ":exec/modes", ":exec/scale", ":exec/watch", ":types"],');
    expect(build).toContain('name = "exec/modes",\n    srcs = ["icd_blocks/exec/modes.cpp"],\n    hdrs = ["icd_blocks/exec/modes.hpp"],\n    copts = ["-ffp-contract=off"],');
    expect(build).toContain('name = "exec/watch",\n    srcs = ["icd_blocks/exec/watch.cpp"],\n    hdrs = ["icd_blocks/exec/watch.hpp"],\n    copts = ["-ffp-contract=off"],');
    expect(build).toContain('name = "types",\n    hdrs = ["icd_blocks/types.hpp"],\n    includes = ["."],\n    deps = ["//src/queue:handle"],');
    expect(build).toContain('name = "exec/horn/calls"');
    expect(build).toContain('# The hand code of exec/horn has no label.');
    for (const [project, more] of [[folderOf(model()), ['--no-bazel']], [folderOf({ ...model(), blockSettings: { bazel: false } }), []]] as const) {
      const none = scratch();
      await generate(project, none, ...more);
      expect(files(none)).toEqual(FILES.filter((f) => f !== 'BUILD.bazel'));
    }
  });

  it('names each library once in BUILD.bazel, and only those of headers that are used', () => {
    const p = model((b) => b.map((x) => (x.name === 'horn' ? { ...x, source: { form: 'class', target: '//src/nav:nav' } } : x.name === 'scale' ? { ...x, source: { form: 'function', target: '//src/nav' } } : x)));
    const q = { ...p, blockTypes: [...p.blockTypes!, opaque(2, 'Other', 'Other', { header: 'handle.hpp', target: '//src:unused' })] };
    const build = blockFiles(q, { source: 's' }).files.find((f) => f.path === 'BUILD.bazel')!.text;
    // In each rule: in the parent, and in the tests of the two blocks.
    expect(build.split('\n)\n').map((rule) => rule.match(/\/\/src\/nav/g)?.length ?? 0).filter(Boolean)).toEqual([1, 1, 1]);
    expect(build).not.toContain('//src:unused');
  });

  it('makes the files of a baseline, with the baseline in every banner', async () => {
    const plain = { ...releasable(), blocks: model().blocks, blockTypes: model().blockTypes };
    const p = { ...plain, committed: designOf(stored(plain)) };
    const { project, error } = release(p, candidateOf(p), '2.4', 'someone', '2026-05-06T07:08:09Z');
    expect(error).toBeUndefined();
    const later = { ...project, blocks: model(wider).blocks };
    const [folder, to] = [folderOf(later), scratch()];
    const made = await generate(folder, to, '--baseline', '2.4');
    expect(made.code).toBe(EXIT.ok);
    const { revision, checksum } = project.baselines[0];
    const source = `baseline 2.4, revision ${revision}, checksum ${checksum}`;
    expect(text(to, 'icd_blocks/exec.cpp').split('\n')[0]).toContain(`Generated from ${source}. Do not edit.`);
    expect(JSON.parse(text(to, 'generated.json')).source).toBe(source);
    expect(text(to, 'icd_blocks/exec/scale.hpp')).not.toContain('// m');
    expect((await generate(folder, to, '--check', '--baseline', '2.4')).code).toBe(EXIT.ok);
    expect((await generate(folder, to, '--check')).code).toBe(EXIT.stale);
  });

  it('writes nothing for a project without blocks', async () => {
    const to = join(scratch(), 'gen');
    const made = await run(['blocks', 'generate', folderOf(releasable()), '--out', to]);
    expect(made.code).toBe(EXIT.ok);
    expect(made.stdout).toContain('The project has no blocks');
    expect(existsSync(to)).toBe(false);
  });

  it('takes a path with a space and a letter outside ASCII, and a folder that is a link', async () => {
    const project = folderOf(model());
    const real = join(scratch(), 'généré code');
    mkdirSync(real);
    const linked = join(scratch(), 'a link');
    link(real, linked);
    expect((await generate(project, linked)).code).toBe(EXIT.ok);
    expect(files(real)).toEqual(FILES);
    expect((await generate(project, real, '--check')).code).toBe(EXIT.ok);
  });

  it('follows no link that leads out of the folder', async () => {
    const [project, to, outside] = [folderOf(model()), scratch(), scratch()];
    link(outside, join(to, 'icd_blocks'));
    const refused = await generate(project, to, '--into-existing');
    expect(refused.code).toBe(EXIT.usage);
    expect(refused.said.error).toContain('leads out of the folder');
    expect(files(outside)).toEqual([]);
  });

  it('writes nothing where the records of the design are, nor in the folder of Git, nor where a file is in the way', async () => {
    const repo = scratch();
    const project = join(repo, 'icd');
    cpSync(folderOf(model()), project, { recursive: true });
    const before = held(project);
    for (const [to, why] of [
      [project, 'the project folder itself'], [repo, 'holds the project folder'], [join(project, 'blocks'), 'only generated'], [join(project, 'History', 'gen'), 'only generated'],
      [join(project, 'gen'), 'only generated'], [join(project, 'generated-code'), 'only generated'], [join(repo, '.git', 'gen'), 'folder of Git'],
    ] as const) {
      const refused = await generate(project, to, '--into-existing');
      expect(refused.code, to).toBe(EXIT.usage);
      expect(refused.said.error, to).toContain(why);
    }
    expect(held(project)).toEqual(before);
    expect(existsSync(join(repo, '.git'))).toBe(false);
    // Inside the project folder one name takes them, and the project reads as before.
    expect((await generate(project, join(project, 'Generated', 'cpp'))).code).toBe(EXIT.ok);
    expect((await run(['check', project, '--json'])).stdout).not.toContain('enerated/');
    const file = join(put(scratch(), { out: 'x' }), 'out');
    expect((await generate(project, file)).said.error).toContain('is a file');
    const to = put(scratch(), { icd_blocks: 'x' });
    expect((await generate(project, to, '--into-existing')).said.error).toContain('is a file, where a folder is to be written');
  });

  it('takes the folder from --out only, and says when the project names another one', async () => {
    const repo = scratch();
    const project = join(repo, 'icd');
    cpSync(folderOf({ ...model(), blockSettings: { generatedFolder: '../gen' } }), project, { recursive: true });
    expect((await run(['blocks', 'generate', project, '--check'])).code).toBe(EXIT.usage);
    const same = await run(['blocks', 'generate', project, '--out', join(repo, 'gen')]);
    expect(same.stdout).not.toContain('names another folder');
    const other = await run(['blocks', 'generate', project, '--out', join(repo, 'old')]);
    expect(other.code).toBe(EXIT.ok);
    expect(other.stdout).toContain('The project names another folder for generated files, ../gen.');
    // A run that was killed left a file: it is named, and stays.
    const left = '.0a1b2c3d-1111-2222-3333-0123456789ab-2.icd-part';
    put(join(repo, 'old'), { [left]: 'x', 'mine.icd-part': 'x' });
    const checked = await run(['blocks', 'generate', project, '--out', join(repo, 'old'), '--check']);
    expect(checked.stdout).toContain(`left these files in the folder: ${left}. One can hold the old text`);
    expect(existsSync(join(repo, 'old', left))).toBe(true);
  });

  it('refuses a list that it cannot use, such as one that names a file outside the folder', async () => {
    const [project, to] = [folderOf(model()), scratch()];
    await generate(project, to);
    const list = JSON.parse(text(to, 'generated.json'));
    for (const [bad, why] of [[{ ...list, files: [{ path: '../x', sha256: 'a' }] }, 'damaged'], [{ ...list, formatVersion: 2 }, 'newer version'], [{ ...list, roots: [] }, 'damaged'], ['{', 'no JSON'], [`{\n<<<<<<< HEAD\n${JSON.stringify(list)}`, 'both sides of a Git merge']] as const) {
      put(to, { 'generated.json': typeof bad === 'string' ? bad : JSON.stringify(bad) });
      const refused = await generate(project, to);
      expect(refused.code).toBe(EXIT.invalid);
      expect(refused.said.error).toContain(why);
    }
  });

  it('takes no file away that the workbench does not make, though the list names it with its checksum', async () => {
    const [project, to] = [folderOf(model()), scratch()];
    await generate(project, to);
    put(to, { 'src/main.cpp': 'mine' });
    const list = JSON.parse(text(to, 'generated.json'));
    put(to, { 'generated.json': JSON.stringify({ ...list, files: [...list.files, { path: 'src/main.cpp', sha256: sha256('mine') }] }) });
    const refused = await generate(project, to);
    expect(refused.code).toBe(EXIT.invalid);
    expect(text(to, 'src/main.cpp')).toBe('mine');
  });

  // A folder that nobody may write to does not stop the administrator, and Windows has no such folder.
  const limited = process.platform !== 'win32' && process.getuid?.() !== 0;

  it.skipIf(!limited)('changes nothing when one file cannot be written', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    const changed = folderOf(model(wider));
    const before = contents(to);
    chmodSync(join(to, 'icd_blocks/exec/scale.hpp'), 0o444);
    const readOnly = await generate(changed, to);
    expect(readOnly.code).toBe(EXIT.fault);
    expect(readOnly.said.error).toContain('may not be written');
    expect(contents(to)).toEqual(before);
    chmodSync(join(to, 'icd_blocks/exec/scale.hpp'), 0o644);

    // The file may be written, but its folder takes no new file.
    chmodSync(join(to, 'icd_blocks/exec'), 0o555);
    const stopped = await generate(changed, to);
    chmodSync(join(to, 'icd_blocks/exec'), 0o755);
    expect(stopped.code).toBe(EXIT.fault);
    expect(stopped.said.error).toContain('Nothing was changed.');
    expect(contents(to)).toEqual(before);
    expect(statSync(join(to, 'icd_blocks/exec')).isDirectory()).toBe(true);
    expect((await generate(changed, to)).code).toBe(EXIT.ok);
  });
});

describe('the folder of generated files', () => {
  const BYTES = Buffer.from([0x2f, 0x2f, 0xe9, 0x0a]);

  it('has every byte back, and nothing else, when a run fails after the first files', async () => {
    const to = put(scratch(), { 'a.hpp': BYTES, 'b.hpp': 'old', 'z/file': 'x' });
    const before = contents(to);
    // The last one cannot be written, as a folder with something in it is there.
    const stopped = new GeneratedFolder(to, []).apply([{ path: 'a.hpp', text: 'new' }, { path: 'new/c.hpp', text: 'c' }, { path: 'z', text: 'z' }], ['b.hpp'], { path: 'list', text: 'l' });
    await expect(stopped).rejects.toThrow('Nothing was changed.');
    expect(contents(to)).toEqual(before);
    expect(existsSync(join(to, 'new'))).toBe(false);
  });

  it('changes no file while there is no room for all of them, and leaves no folder that it made', async () => {
    const to = put(scratch(), { 'a.hpp': 'old' });
    const before = contents(to);
    const full = vi.mocked(fs.writeFile).mockRejectedValue(Object.assign(new Error('no space left'), { code: 'ENOSPC' }));
    try {
      await expect(new GeneratedFolder(to, []).apply([{ path: 'a.hpp', text: 'new' }], [])).rejects.toThrow('Nothing was changed. no space left');
      const none = join(scratch(), 'x', 'y');
      await expect(new GeneratedFolder(none, []).apply([{ path: 'a.hpp', text: 'new' }], [])).rejects.toThrow('no space left');
      expect(existsSync(join(none, '..'))).toBe(false);
    } finally { full.mockReset(); }
    expect(contents(to)).toEqual(before);
  });

  it('says which files it could not put back, and keeps their old text', async () => {
    const to = put(scratch(), { 'a.hpp': 'old', 'b.hpp': 'old b' });
    const { rename: move } = await vi.importActual<typeof fs>('node:fs/promises');
    let moves = 0;
    const broken = vi.mocked(fs.rename).mockImplementation(async (a, b) => { if (++moves > 1) throw new Error('disk gone'); return move(a, b); });
    let said = '';
    try { await new GeneratedFolder(to, []).apply([{ path: 'a.hpp', text: 'new' }, { path: 'b.hpp', text: 'new' }], []); } catch (e) { said = (e as Error).message; } finally { broken.mockReset(); }
    expect(said).toContain('could not be put back');
    expect(said).not.toContain('Nothing was changed');
    expect(readFileSync(/a\.hpp \(its old text is in ([^)]+)\)/.exec(said)![1], 'utf8')).toBe('old');
  });
});

describe('a file of ours in other case', () => {
  const about = { workbench: '1.0.0', source: 's' };
  const made = { files: [{ path: 'icd_blocks/A.hpp', text: 'new' }], once: [], hand: [], leftOut: [], tests: true, noLabel: [], roots: ['r'], paths: new Map<string, string>() };
  const last = { formatVersion: 1, ...about, roots: ['r'], once: [], leftOut: [], files: [{ path: 'icd_blocks/a.hpp', sha256: sha256('old') }] };

  it('is another file where case tells files apart, and then somebody else has made it', () => {
    expect(compareFiles(made, new Map([['icd_blocks/A.hpp', 'mine'], ['icd_blocks/a.hpp', 'old']]), last, about)).toMatchObject({ foreign: ['icd_blocks/A.hpp'], remove: ['icd_blocks/a.hpp'] });
  });

  it('is the same file where the disk says so, and is not taken away when it is as it has to be', () => {
    const disk = (text: string) => new Map([['icd_blocks/A.hpp', text], ['icd_blocks/a.hpp', text]]);
    const spelled = new Map([['icd_blocks/A.hpp', 'icd_blocks/a.hpp']]);
    expect(compareFiles(made, disk('mine'), last, about, spelled)).toMatchObject({ foreign: [], write: made.files, remove: ['icd_blocks/a.hpp'] });
    expect(compareFiles(made, disk('new'), last, about, spelled)).toMatchObject({ foreign: [], write: [], remove: [] });
  });
});

describe('a file that is written once', () => {
  const about = { workbench: '1.0.0', source: 's' };
  const made = { files: [], once: [{ path: 'cases/a.hpp', text: 'new\n' }], hand: [], leftOut: [], tests: true, noLabel: [], roots: ['r'], paths: new Map<string, string>() };

  it('is written when it is not there, and is never looked at again', () => {
    const first = compareFiles(made, new Map(), undefined, about);
    expect(first.write).toEqual(made.once);
    const last = readManifest(first.manifest.text);
    if ('why' in last) throw new Error(last.why);
    const mine = new Map([['cases/a.hpp', 'mine\n'], ['generated.json', first.manifest.text]]);
    expect(compareFiles(made, mine, last, about)).toMatchObject({ differences: [], write: [], remove: [] });
    // Nor is it taken away when it is no longer asked for.
    expect(compareFiles({ ...made, once: [] }, mine, last, about).remove).toEqual([]);
  });

  it('is what a test of a block needs from the team', () => {
    expect(blockFiles(model(), { source: 's' }).hand.map((f) => f.path).sort()).toEqual(HAND);
  });
});
