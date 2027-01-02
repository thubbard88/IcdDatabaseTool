// @vitest-environment node
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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
  'icd_blocks/exec/watch.cpp', 'icd_blocks/exec/watch.hpp', 'icd_blocks/types.hpp',
];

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
    expect(list).toMatchObject({ formatVersion: 1, source: 'working copy on baseline 2.3', roots: [blockId(1)], once: [], leftOut: [] });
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
  });

  it('takes away what is no longer generated, and leaves and names what was changed by hand', async () => {
    const to = scratch();
    await generate(folderOf(model()), to);
    put(to, { 'icd_blocks/exec/modes.cpp': '// mine\n' });
    const without = folderOf(model((b) => b.filter((x) => x.name !== 'modes')));
    const checked = await generate(without, to, '--check');
    expect(states(checked.said)).toEqual(expect.arrayContaining(['no longer generated: icd_blocks/exec/modes.cpp', 'no longer generated: icd_blocks/exec/modes.hpp']));
    const made = await generate(without, to);
    expect(made.said).toMatchObject({ removed: ['icd_blocks/exec/modes.hpp'], kept: ['icd_blocks/exec/modes.cpp'] });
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
    const renamed = model((b) => b.map((x) => (x.name === 'horn' ? { ...x, name: 'Horn' } : x)));
    const project = folderOf(renamed);
    expect((await generate(project, to)).code).toBe(EXIT.ok);
    expect(files(to)).toContain('icd_blocks/exec/Horn/calls.hpp');
    expect(files(to).filter((f) => f.includes('horn'))).toEqual([]);
    expect((await generate(project, to, '--check')).code).toBe(EXIT.ok);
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
    expect(JSON.parse(text(to, 'generated.json')).leftOut.map((x: { block: string }) => x.block)).toEqual([blockId(1), blockId(4)]);
    expect((await generate(broken, to, '--check', '--fail-on', 'none')).code).toBe(EXIT.ok);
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
      [project, 'the project folder itself'], [repo, 'holds the project folder'], [join(project, 'blocks'), 'data folder'], [join(project, 'History', 'gen'), 'data folder'],
      [join(project, 'committed'), 'data folder'], [join(repo, '.git', 'gen'), 'folder of Git'],
    ] as const) {
      const refused = await generate(project, to, '--into-existing');
      expect(refused.code, to).toBe(EXIT.usage);
      expect(refused.said.error, to).toContain(why);
    }
    expect(held(project)).toEqual(before);
    expect(existsSync(join(repo, '.git'))).toBe(false);
    // Another folder inside the project folder is allowed, and the project reads as before.
    expect((await generate(project, join(project, 'gen'))).code).toBe(EXIT.ok);
    expect((await run(['check', project, '--json'])).stdout).not.toContain('gen/');
    const file = join(put(scratch(), { out: 'x' }), 'out');
    expect((await generate(project, file)).said.error).toContain('is a file');
    const to = put(scratch(), { icd_blocks: 'x' });
    expect((await generate(project, to, '--into-existing')).said.error).toContain('is a file, where a folder is to be written');
  });

  it('takes the folder that the project names without --out, inside the Git repository only', async () => {
    const withSetting = (generatedFolder: string) => {
      const repo = scratch();
      mkdirSync(join(repo, '.git'));
      cpSync(folderOf({ ...model(), blockSettings: { generatedFolder } }), join(repo, 'icd'), { recursive: true });
      return repo;
    };
    const bare = await run(['blocks', 'generate', folderOf(model())]);
    expect(bare.code).toBe(EXIT.usage);
    const repo = withSetting('../gen');
    expect((await run(['blocks', 'generate', join(repo, 'icd')])).code).toBe(EXIT.ok);
    expect(files(join(repo, 'gen'))).toEqual(FILES);
    expect((await run(['blocks', 'generate', join(repo, 'icd'), '--check'])).code).toBe(EXIT.ok);
    const out = await run(['blocks', 'generate', join(withSetting('../../out'), 'icd'), '--json']);
    expect(out.code).toBe(EXIT.usage);
    expect(JSON.parse(out.stdout).error).toContain('outside the Git repository');
    const plain = folderOf({ ...model(), blockSettings: { generatedFolder: '../gen' } });
    expect(JSON.parse((await run(['blocks', 'generate', plain, '--json'])).stdout).error).toContain('in no Git repository');
    expect(existsSync(join(plain, '..', 'gen', 'generated.json'))).toBe(false);
  });

  it('refuses a list that it cannot use, such as one that names a file outside the folder', async () => {
    const [project, to] = [folderOf(model()), scratch()];
    await generate(project, to);
    const list = JSON.parse(text(to, 'generated.json'));
    for (const [bad, why] of [[{ ...list, files: [{ path: '../x', sha256: 'a' }] }, 'damaged'], [{ ...list, formatVersion: 2 }, 'newer version'], ['{', 'no JSON']] as const) {
      put(to, { 'generated.json': typeof bad === 'string' ? bad : JSON.stringify(bad) });
      const refused = await generate(project, to);
      expect(refused.code).toBe(EXIT.invalid);
      expect(refused.said.error).toContain(why);
    }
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

    // The file may be written, but its folder takes no new file: the files that were written before are put back.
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

describe('a file that is written once', () => {
  const about = { workbench: '1.0.0', source: 's' };
  const made = { files: [], once: [{ path: 'cases/a.hpp', text: 'new\n' }], leftOut: [], roots: ['r'] };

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

  it('is in the files of no block yet', () => {
    expect(blockFiles(model(), { source: 's' }).once).toEqual([]);
  });
});
