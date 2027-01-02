import { blockById, blockPath } from '../core/blocks/find';
import { blockFiles, compareFiles, isOfAnother, MANIFEST, pathsOf, readManifest, type Manifest } from '../core/blocks/generate/files';
import { CASES_FOLDER } from '../core/blocks/generate/harness';
import { plural } from '../core/routing';
import { GeneratedFolder } from './output';
import { findBaseline, versionOf, type Opened } from './project';
import { EXIT, Refusal, section, type Classes, type Result } from './result';

/** `blocks generate`: writes the generated code of the blocks into a folder, or with --check says how the folder differs. */

export const BLOCKS_CLASSES: Classes = { 'left-out': 'failing' };

export interface BlocksChoice { out: string; baseline?: string; check: boolean; intoExisting: boolean; bazel: boolean }

export async function blocksGenerate(o: Opened, choice: BlocksChoice, workbench: string): Promise<Result> {
  const { p } = versionOf(o, choice.baseline);
  const baseline = choice.baseline === undefined ? undefined : findBaseline(o, choice.baseline);
  // No time, no person and no path: the same baseline gives the same bytes.
  const source = baseline ? `baseline ${baseline.label}, revision ${baseline.revision}, checksum ${baseline.checksum}` : `working copy on baseline ${p.baseline || 'none'}`;
  // Whether BUILD.bazel is wanted is a setting of the project, which a baseline does not hold.
  const made = blockFiles({ ...p, blockSettings: o.project.blockSettings }, { source, bazel: choice.bazel });

  const folder = new GeneratedFolder(choice.out, [o.folder]);
  await folder.check([MANIFEST]);
  const list = (await folder.read([MANIFEST])).get(MANIFEST);
  let last: Manifest | undefined;
  if (list !== undefined) {
    const read = readManifest(list);
    if ('why' in read) throw new Refusal(EXIT.invalid, `${MANIFEST} in ${choice.out} cannot be used. ${read.why}`);
    last = read;
  }
  if (isOfAnother(made, last)) throw new Refusal(EXIT.usage, `${choice.out} holds the generated files of another project: this one has none of their root blocks. Give each project a folder of its own. If they are old files of this project, remove them yourself.`);
  if (!last && !choice.check && !choice.intoExisting && made.files.length && await folder.holdsFiles()) {
    throw new Refusal(EXIT.usage, `${choice.out} holds files and no ${MANIFEST}. Name an empty folder, or add --into-existing.`);
  }
  await folder.check(pathsOf(made, last));
  // All files of the team, also those that no list names: one side of a Git merge can have lost them from generated.json.
  const held = await folder.read([...new Set([...pathsOf(made, last), ...await folder.headers(CASES_FOLDER.slice(0, -1))])]);
  const { differences, write, remove, foreign, manifest } = compareFiles(made, held, last, { workbench, source }, await folder.spelled([...held.keys()]));

  const leftOut = made.leftOut.map((x) => ({ block: x.block, name: blockById(p, x.block) ? blockPath(p, x.block).join('/') : x.block, reason: x.reason }));
  const hand = (x: { byHand: boolean }) => (x.byHand ? ', changed by hand' : '');
  const other = last && last.workbench !== workbench ? [`The files were written by ICD Workbench ${last.workbench}.`] : [];
  const counts = { 'left-out': leftOut.length };
  const empty = !made.files.length && !last;

  if (!choice.check && !empty) {
    if (foreign.length) throw new Refusal(EXIT.usage, `Nothing was written. ${choice.out} has files that ICD Workbench did not make, where it would write: ${foreign.join(', ')}. Move them away.`);
    const listed = new Set(last?.files.map((f) => f.path));
    // A run that is stopped in the middle must know its new files as its own: they go into the list before they are written.
    const news = write.filter((f) => made.files.includes(f) && !listed.has(f.path));
    const first = news.length ? { path: MANIFEST, text: `${JSON.stringify({ ...JSON.parse(manifest.text), files: [...(last?.files ?? []), ...JSON.parse(manifest.text).files.filter((f: { path: string }) => !listed.has(f.path))] }, null, 2)}\n` } : undefined;
    const listChanged = differences.some((d) => d.path === MANIFEST);
    const all = [...write, ...(listChanged ? [manifest] : [])];
    if (all.length || remove.length) await folder.apply(all, remove, first);
  }

  const toRun = differences.filter((d) => d.state !== 'no longer used').length;
  const kept = differences.filter((d) => d.state === 'no longer generated' && !remove.includes(d.path));
  const done = differences.map((d) => {
    if (d.state === 'no longer used') return `${d.state}: ${d.path}. ${d.why}`;
    if (choice.check) return `${d.state}: ${d.path}${hand(d)}`;
    if (d.state === 'no longer generated') return remove.includes(d.path) ? `${d.path}: removed, no longer generated` : `${d.path}: no longer generated, but changed by hand. It was left. Remove it yourself`;
    return `${d.path}: written${d.byHand ? ', it had been changed by hand' : ''}`;
  });
  return {
    data: { check: choice.check, out: choice.out, differences, ...(choice.check ? {} : { written: write.map((f) => f.path), removed: remove, kept: kept.map((d) => d.path) }), leftOut },
    text: [
      ...other,
      ...(empty ? [leftOut.length ? 'No file can be generated.' : 'The project has no blocks, so there is nothing to generate.']
        : !done.length ? [`${plural(made.files.length, 'file')} in ${choice.out}, ${choice.check ? 'all as they would be written' : 'all up to date'}.`]
          : ['', ...done, ...(choice.check && toRun ? ['', `Run the command without --check to write the ${plural(toRun, 'file')}.`] : [])]),
      ...section('Left out:', leftOut.map((x) => x.reason)),
    ],
    counts,
    stale: choice.check && differences.length > 0,
  };
}
