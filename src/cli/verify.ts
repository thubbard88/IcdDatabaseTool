import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { exportProblem, GENERATOR, identityRows, POLICY_ROWS, policyRows } from '../core/baselines';
import { readAudit } from '../core/auditMark';
import { parseCsv } from '../core/csv';
import { madeWith, MANIFEST_VERSION, otherwise, packageText, readOptions, readProvenance, type ReleaseOptions } from '../core/provenance';
import { MANIFEST, missingRequired, releaseFiles, withRequired } from '../core/releaseFiles';
import { policyChecksum } from '../core/releasePolicy';
import type { Baseline } from '../core/model/types';
import { plural } from '../core/routing';
import { sha256 } from '../core/sha256';
import type { Opened } from './project';
import { byKey, compare, EXIT, Refusal, section, type Classes, type Result } from './result';

/**
 * `release verify`: holds an exported release against its manifest, and the manifest against the baseline.
 *
 * The files are made again from the baseline. When the manifest names this very build, every difference is an error. When
 * it names another one, or is from before that was recorded, a difference can have that reason and is only a warning.
 */

export const VERIFY_CLASSES: Classes = { error: 'failing', warning: 'failing', omitted: 'failing' };

interface Entry { path: string; result: string; sum: string; reason: string }
interface Problem { key: string; level: 'Error' | 'Warning'; path: string | null; text: string }

const COLUMNS = ['file', 'result', 'sha256', 'reason'];

export function readManifest(text: string) {
  const rows = parseCsv(text);
  const at = rows.findIndex((r) => COLUMNS.every((c, i) => r[i] === c));
  if (at < 0) throw new Refusal(EXIT.invalid, `${MANIFEST} is not a list of release files: it has no row with ${COLUMNS.join(', ')}.`);
  const provenance = readProvenance(rows.slice(0, at));
  if (!(provenance.version <= MANIFEST_VERSION)) throw new Refusal(EXIT.invalid, `${MANIFEST} is of version ${provenance.version}, and this program knows up to ${MANIFEST_VERSION}. Use the version of ICD Workbench that made it, or a later one.`);
  return { identity: new Map(rows.slice(0, at).map(([name, value = '']) => [name, value])), provenance, audit: readAudit(rows.slice(0, at)), entries: rows.slice(at + 1).map(([p = '', result = '', sum = '', reason = '']): Entry => ({ path: p, result, sum, reason })) };
}

/** Everything below a folder that is not a folder, with "/" between the parts. */
async function below(folder: string, at = ''): Promise<{ path: string; link: boolean }[]> {
  const found = await fs.readdir(path.join(folder, at), { withFileTypes: true });
  return (await Promise.all(found.map(async (f) => { const name = at ? `${at}/${f.name}` : f.name; return f.isDirectory() ? below(folder, name) : [{ path: name, link: f.isSymbolicLink() }]; }))).flat();
}

/** How the checks of a release with a policy are marked. Section 4 of docs/design/release-policy.md has the three. */
function mark({ policy, checked }: Baseline): string {
  if (checked) return `Checked again by the account ${checked.by} with checker ${checked.version}, ${checked.date}, as the release says.`;
  return policy!.effective.selfApproval === null ? 'Checks as reported by the workbench that released it.' : 'Checks as reported by the releasing account. Not checked again.';
}

export async function verify(folder: string, o: Opened, label: string | undefined): Promise<Result> {
  let text: string;
  let there: Map<string, { link: boolean }>;
  try {
    text = await fs.readFile(path.join(folder, MANIFEST), 'utf8');
    there = new Map((await below(folder)).map((f) => [f.path, f]));
  } catch (e) {
    throw new Refusal(EXIT.invalid, (e as NodeJS.ErrnoException).code === 'ENOENT' ? `${folder} has no ${MANIFEST}, so it is not a complete release: the manifest is written last. Name the folder icd-release-... itself.` : `${folder} could not be read: ${(e as Error).message}`);
  }
  const { identity, provenance, entries } = readManifest(text);
  const problems: Problem[] = [];
  const say = (rule: string, level: Problem['level'], at: string | null, words: string) => problems.push({ key: `${rule}:${at ?? 'release'}`, level, path: at, text: words });

  const id = identity.get('# Baseline') ?? '';
  const b = o.project.baselines.find((x) => (x.id ?? x.label) === id);
  if (!b) say('release-baseline', 'Error', null, `The manifest is of baseline ${id || 'nothing named'}, which ${o.folder} does not have.`);
  else if (label !== undefined && b.label !== label) say('release-baseline', 'Error', null, `The manifest is of baseline ${b.label}, not of ${label}.`);
  const altered = b && exportProblem(b);
  if (altered) say('release-baseline-altered', 'Error', null, altered);
  // A row about a policy that the baseline does not have is as wrong as one that says something else.
  const byPolicy = b ? policyRows(b) : [];
  for (const [name, value] of b ? [...identityRows(b), ...POLICY_ROWS.map((row) => [row, byPolicy.find((r) => r[0] === row)?.[1] ?? ''])] : []) {
    if ((identity.get(String(name)) ?? '') !== String(value)) say('release-identity', 'Error', String(name).replace('# ', ''), `The manifest says ${identity.get(String(name)) || 'nothing'}, and the baseline ${value || 'nothing'}.`);
  }

  // An older manifest does not say what the structs hold, so either kind is accepted.
  const choices: ReleaseOptions[] = provenance.made ? [readOptions(provenance.made.options).options] : [{ mode: 'values' }, { mode: 'raw' }];
  const other = provenance.made && otherwise(provenance.made, madeWith(choices[0]));
  if (other?.length) say('release-generator', 'Warning', null, `Another program made these files, so that this one may make others from the same baseline. ${other.join(' ')}`);
  const strict = other && !other.length ? 'Error' : 'Warning';
  const why = strict === 'Error' ? 'This very program made the release, so the file and the manifest were both changed.' : 'Either another version exported it, or the file and the manifest were both changed.';
  const made = b && !altered ? choices.map((c) => new Map(releaseFiles(b, c.mode, c).map((f) => [f.path, f]))) : [];
  const listed = new Set<string>([MANIFEST]);
  const files = [];
  for (const e of [...entries].sort((x, y) => compare(x.path, y.path))) {
    if (listed.has(e.path)) { say('release-listed-twice', 'Error', e.path, 'It is in the manifest more than once, or is the manifest itself.'); continue; }
    listed.add(e.path);
    const file = there.get(e.path);
    let state = 'ok';
    if (e.result !== 'included') {
      state = e.result;
      if (e.result !== 'skipped' && e.result !== 'left out') say('release-entry', 'Error', e.path, `The manifest says "${e.result}" of it, which means nothing here.`);
      else if (file) say('release-omitted-present', 'Error', e.path, `The manifest says it was ${e.result}, but it is there.`);
      if (e.result === 'skipped' && made.some((m) => m.get(e.path) && !m.get(e.path)!.skip)) say('release-omission', strict, e.path, 'The manifest says it was skipped, but this program can make it from the baseline.');
    } else if (!file) {
      // Also a path that leads out of the folder: only what was found in it is ever read.
      state = 'missing';
      say('release-missing', 'Error', e.path, 'It is in the manifest and not in the folder.');
    } else if (file.link) {
      state = 'link';
      say('release-link', 'Error', e.path, 'It is a link to another place, not a file of the release.');
    } else {
      const sum = sha256(await fs.readFile(path.join(folder, e.path)));
      if (sum !== e.sum) {
        state = 'changed';
        say('release-changed', 'Error', e.path, `Its content is not what was exported. The manifest has sha256 ${e.sum || 'nothing'}, the file ${sum}.`);
      } else if (made.length) {
        const again = made.flatMap((m) => m.get(e.path) ?? []);
        // Some files name the version that made them. That alone is no difference.
        const then = provenance.made?.generator;
        const asThen = (made: Uint8Array) => (then && then !== GENERATOR ? Buffer.from(Buffer.from(made).toString('latin1').replaceAll(GENERATOR, then), 'latin1') : made);
        if (!again.some((f) => { if (f.skip) return false; const x = f.make(); return sha256(x) === sum || sha256(asThen(x)) === sum; })) say('release-not-reproduced', strict, e.path, `It agrees with the manifest, but this program makes something else from the baseline. ${why}`);
      }
    }
    files.push({ path: e.path, listed: e.result, state, sha256: e.sum || null, reason: e.reason || null });
  }
  for (const p of there.keys()) if (!listed.has(p)) say('release-unlisted', 'Error', p, 'It is in the folder and not in the manifest.');
  for (const p of made[0]?.keys() ?? []) if (!listed.has(p)) say('release-not-mentioned', strict, p, 'This program would make it from the baseline, and the manifest does not mention it.');
  // Only of a release that was made under a policy. Its checksum is worked out again, as that of its content is.
  const policy = b?.policy;
  if (policy) {
    if (policyChecksum(policy.effective) !== policy.checksum) say('release-policy-altered', 'Error', null, 'The release policy that the baseline holds no longer matches its checksum. It has been altered since release.');
    if (!b.evaluation) say('release-not-evaluated', 'Error', null, 'The release does not hold what was found by its policy.');
    else if (b.evaluation.policy?.checksum !== policy.checksum || b.evaluation.candidate.checksum !== b.checksum) say('release-policy-altered', 'Error', null, 'What the release says was found is of another policy or content than it holds.');
    if (policy.effective.recheck && !b.checked) say('release-not-checked', 'Error', null, 'Its release policy asks for a second check, and the release holds none.');
    const listedAs = new Map(files.map((f) => [f.path, f.listed]));
    const all = altered ? [] : releaseFiles(b, choices[0].mode, withRequired(choices[0], policy.effective.files));
    for (const m of missingRequired(all, policy.effective.files, (f) => (listedAs.get(f.path) === 'included' ? undefined : listedAs.get(f.path) ?? 'not mentioned'))) {
      say('release-required', 'Error', m.path, `The release policy asks for ${m.item}, and the release does not hold it: ${m.text}.`);
    }
  }
  const skipped = files.filter((f) => f.listed === 'skipped').length;
  if (skipped) say('release-incomplete', 'Warning', null, `The release is not complete: ${plural(skipped, 'file')} skipped as not ready.`);
  if (provenance.package !== undefined && provenance.package !== packageText(skipped)) say('release-identity', 'Error', 'Package', `The manifest says the package is ${provenance.package || 'nothing'}, and its lines that it is ${packageText(skipped)}.`);

  problems.sort((x, y) => compare(x.level, y.level) || byKey(x, y));
  const count = (level: Problem['level']) => problems.filter((p) => p.level === level).length;
  const omitted = files.filter((f) => f.listed !== 'included');
  const lines = (level: Problem['level']) => problems.filter((p) => p.level === level).flatMap((p) => [p.key, `  ${p.text}`]);
  return {
    data: { release: { baseline: id, label: b?.label ?? null, revision: identity.get('# Revision') ?? null, checksum: identity.get('# Checksum') ?? null, manifestVersion: provenance.version, generator: provenance.made?.generator ?? null, commit: provenance.made?.commit ?? null, templates: provenance.made?.templates ?? null, options: provenance.made?.options ?? null, complete: !skipped, ...(policy ? { policy: { number: policy.number, preset: policy.effective.preset, checksum: policy.checksum }, evaluation: b.evaluation?.result ?? null, checked: b.checked ?? null } : {}) }, findings: problems, files, summary: { errors: count('Error'), warnings: count('Warning'), files: files.length - omitted.length, omitted: omitted.length } },
    text: [
      '', provenance.made ? `Made by ${provenance.made.generator}, commit ${provenance.made.commit}.` : 'The manifest is from before it said what made the files.',
      ...(policy ? [`Release policy: ${policy.effective.preset}, number ${policy.number}, sha256 ${policy.checksum}`, mark(b)] : []),
      ...section('Errors', lines('Error')), ...section('Warnings', lines('Warning')), ...section('Not in the release', omitted.map((f) => `${f.path}: ${f.listed}. ${f.reason ?? ''}`.trim())),
      '', `${plural(files.length - omitted.length, 'file')} in the manifest, ${omitted.length} omitted. ${plural(count('Error'), 'error')}, ${plural(count('Warning'), 'warning')}.`,
      'This compares checksums. It does not show who made the files.',
    ],
    counts: { error: count('Error'), warning: count('Warning'), omitted: omitted.length },
  };
}
