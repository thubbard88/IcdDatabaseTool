import { blockById, blockPath } from '../core/blocks/find';
import { blockFiles, MANIFEST } from '../core/blocks/generate/files';
import { folderRefusal } from '../core/blocks/sources';
import { plural } from '../core/routing';
import { compareFolder, FolderRefusal, GeneratedFolder, lastRun, settingPlace, workingSource, writeFolder } from '../storage/generatedFiles';
import { findBaseline, versionOf, type Opened } from './project';
import { EXIT, Refusal, section, type Classes, type Result } from './result';

/** `blocks generate`: writes the generated code of the blocks into a folder, or with --check says how the folder differs. */

export const BLOCKS_CLASSES: Classes = { 'left-out': 'failing' };

export interface BlocksChoice { /** Absent: the folder of generated files that the project names. */ out?: string; baseline?: string; check: boolean; intoExisting: boolean; bazel: boolean }

/** Where the project says that the generated files are. Refused where that leads out of what a setting may name. */
async function storedFolder(o: Opened): Promise<string> {
  const setting = o.project.blockSettings?.generatedFolder;
  if (!setting) throw new Refusal(EXIT.usage, 'Name the folder for the generated files with --out, or set the folder of generated files in the project.');
  const refused = folderRefusal('generatedFolder', setting);
  const place = refused ? { why: refused } : await settingPlace(o.folder, setting);
  if ('why' in place) throw new Refusal(EXIT.usage, `${place.why} It is the folder of generated files that the project names. Another one can be named with --out.`);
  return place.at;
}

export async function blocksGenerate(o: Opened, choice: BlocksChoice, workbench: string): Promise<Result> {
  try {
    return await generate(o, { ...choice, out: choice.out ?? await storedFolder(o) }, workbench);
  } catch (e) {
    if (e instanceof FolderRefusal) throw new Refusal(EXIT[e.kind], e.message);
    throw e;
  }
}

async function generate(o: Opened, choice: BlocksChoice & { out: string }, workbench: string): Promise<Result> {
  const { p } = versionOf(o, choice.baseline);
  const baseline = choice.baseline === undefined ? undefined : findBaseline(o, choice.baseline);
  // No time, no person and no path: the same baseline gives the same bytes.
  const source = baseline ? `baseline ${baseline.label}, revision ${baseline.revision}, checksum ${baseline.checksum}` : workingSource(p);
  // Whether BUILD.bazel is wanted is a setting of the project, which a baseline does not hold.
  const made = blockFiles({ ...p, blockSettings: o.project.blockSettings }, { source, bazel: choice.bazel });

  const folder = new GeneratedFolder(choice.out, [o.folder]);
  const last = await lastRun(folder, made, choice.out);
  if (!last && !choice.check && !choice.intoExisting && made.files.length && await folder.holdsFiles()) {
    throw new Refusal(EXIT.usage, `${choice.out} holds files and no ${MANIFEST}. Name an empty folder, or add --into-existing.`);
  }
  const compared = await compareFolder(folder, made, last, { workbench, source });
  const { differences, write, remove, foreign } = compared;

  const leftOut = made.leftOut.map((x) => ({ block: x.block, name: blockById(p, x.block) ? blockPath(p, x.block).join('/') : x.block, reason: x.reason }));
  const hand = (x: { byHand: boolean }) => (x.byHand ? ', changed by hand' : '');
  const other = last && last.workbench !== workbench ? [`The files were written by ICD Workbench ${last.workbench}.`] : [];
  const counts = { 'left-out': leftOut.length };
  const empty = !made.files.length && !last;

  if (!choice.check && !empty) {
    if (foreign.length) throw new Refusal(EXIT.usage, `Nothing was written. ${choice.out} has files that ICD Workbench did not make, where it would write: ${foreign.join(', ')}. Move them away.`);
    await writeFolder(folder, made, last, compared);
  }

  const kept = differences.filter((d) => d.state === 'no longer generated' && !remove.includes(d.path));
  const done = differences.map((d) => {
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
          : ['', ...done, ...(choice.check ? ['', `Run the command without --check to write the ${plural(differences.length, 'file')}.`] : [])]),
      ...section('Left out:', leftOut.map((x) => x.reason)),
    ],
    counts,
    stale: choice.check && differences.length > 0,
  };
}
