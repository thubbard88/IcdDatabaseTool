import * as path from 'node:path';
import { blockById, blockPath } from '../core/blocks/find';
import { blockFiles, MANIFEST, toRunFor } from '../core/blocks/generate/files';
import { visibilityRefusal } from '../core/blocks/sources';
import { plural } from '../core/routing';
import { compareFolder, FolderRefusal, GeneratedFolder, lastRun, leftLine, realPlace, workingSource, writeFolder } from '../storage/generatedFiles';
import { findBaseline, versionOf, type Opened } from './project';
import { EXIT, Refusal, section, type Classes, type Result } from './result';

/** `blocks generate`: writes the generated code of the blocks into a folder, or with --check says how the folder differs. */

export const BLOCKS_CLASSES: Classes = { 'left-out': 'failing', 'not-tested': 'unassessed' };

export interface BlocksChoice { out: string; baseline?: string; check: boolean; intoExisting: boolean; bazel: boolean; tests: boolean }

/**
 * A line when the project names another folder than --out. The command never takes the folder from the project: a change of
 * the project could point the check of a CI job at another folder, which looks up to date.
 */
async function elsewhere(o: Opened, out: string): Promise<string[]> {
  const setting = o.project.blockSettings?.generatedFolder;
  if (!setting) return [];
  const leads = async (at: string) => realPlace(at).catch(() => at);
  const named = await leads(path.resolve(await leads(path.resolve(o.folder)), setting));
  return named === await leads(path.resolve(out)) ? [] : [`The project names another folder for generated files, ${setting}. This run used ${out}.`];
}

export async function blocksGenerate(o: Opened, choice: BlocksChoice, workbench: string): Promise<Result> {
  try {
    return await generate(o, choice, workbench);
  } catch (e) {
    if (e instanceof FolderRefusal) throw new Refusal(EXIT[e.kind], e.message);
    throw e;
  }
}

async function generate(o: Opened, choice: BlocksChoice, workbench: string): Promise<Result> {
  const { p } = versionOf(o, choice.baseline);
  const baseline = choice.baseline === undefined ? undefined : findBaseline(o, choice.baseline);
  // No time, no person and no path: the same baseline gives the same bytes.
  const source = baseline ? `baseline ${baseline.label}, revision ${baseline.revision}, checksum ${baseline.checksum}` : workingSource(p);
  const settings = o.project.blockSettings;
  const unseen = choice.bazel && settings?.bazel !== false ? visibilityRefusal(settings?.bazelVisibility ?? []) : undefined;
  if (unseen) throw new Refusal(EXIT.invalid, `Nothing was written. The setting of who may use the libraries cannot be used. ${unseen}`);
  // Whether BUILD.bazel is wanted is a setting of the project, which a baseline does not hold.
  const made = blockFiles({ ...p, blockSettings: settings }, { source, bazel: choice.bazel, tests: choice.tests });

  const folder = new GeneratedFolder(choice.out, [o.folder]);
  const last = await lastRun(folder, made, choice.out);
  if (!last && !choice.check && !choice.intoExisting && made.files.length && await folder.holdsFiles()) {
    throw new Refusal(EXIT.usage, `${choice.out} holds files and no ${MANIFEST}. Name an empty folder, or add --into-existing.`);
  }
  const compared = await compareFolder(folder, made, last, { workbench, source });
  const { differences, write, remove, foreign, left, notRun } = compared;

  const leftOut = made.leftOut.map((x) => ({ block: x.block, name: blockById(p, x.block) ? blockPath(p, x.block).join('/') : x.block, reason: x.reason }));
  const hand = (x: { byHand: boolean }) => (x.byHand ? ', changed by hand' : '');
  const other = last && last.workbench !== workbench ? [`The files were written by ICD Workbench ${last.workbench}.`] : [];
  // Without test programs no block is tested, so a setting of the project cannot make that pass.
  const counts = { 'left-out': leftOut.length, 'not-tested': made.tests ? notRun.length : made.paths.size - leftOut.length };
  const empty = !made.files.length && !last;

  if (!choice.check && !empty) {
    if (foreign.length) throw new Refusal(EXIT.usage, `Nothing was written. ${choice.out} has files that ICD Workbench did not make, where it would write: ${foreign.join(', ')}. Move them away.`);
    await writeFolder(folder, made, last, compared);
  }

  const toRun = toRunFor(differences).length;
  const kept = differences.filter((d) => d.state === 'no longer generated' && !remove.includes(d.path));
  const done = differences.map((d) => {
    if (d.state === 'no longer used') return `${d.state}: ${d.path}. ${d.why}`;
    if (choice.check) return `${d.state}: ${d.path}${hand(d)}`;
    if (d.state === 'no longer generated') return remove.includes(d.path) ? `${d.path}: removed, no longer generated` : `${d.path}: no longer generated, but changed by hand. It was left. Remove it yourself`;
    return `${d.path}: written${d.byHand ? ', it had been changed by hand' : ''}`;
  });
  return {
    data: { check: choice.check, out: choice.out, differences, ...(choice.check ? {} : { written: write.map((f) => f.path), removed: remove, kept: kept.map((d) => d.path) }), leftOut, tests: made.tests, notTested: notRun },
    text: [
      ...other,
      ...await elsewhere(o, choice.out),
      ...leftLine(left),
      ...(empty ? [leftOut.length ? 'No file can be generated.' : 'The project has no blocks, so there is nothing to generate.']
        : !done.length ? [`${plural(made.files.length, 'file')} in ${choice.out}, ${choice.check ? 'all as they would be written' : 'all up to date'}.`]
          : ['', ...done, ...(choice.check && toRun ? ['', `Run the command without --check to write the ${plural(toRun, 'file')}.`] : [])]),
      ...section('Left out:', leftOut.map((x) => x.reason)),
      ...section('Not tested. The test of these blocks runs nothing yet:', notRun.map((x) => x.reason)),
      ...(made.files.length && !made.tests ? ['', `No block is tested: the test programs are left out${choice.tests ? ' by the settings of the project' : ''}.`] : []),
    ],
    counts,
    stale: choice.check && differences.length > 0,
  };
}
