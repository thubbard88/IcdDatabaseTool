import { readFile } from 'node:fs/promises';
import { nothingListed, runsSince, type RunsSince } from '../core/blocks/runs';
import { evaluateRelease, type Reason } from '../core/releaseEvaluation';
import { policyIn, presetPolicy, PRESETS, readReleasePolicy, rulingOf, type Numbered, type PresetName, type ReleasePolicy } from '../core/releasePolicy';
import { plural } from '../core/routing';
import type { Opened } from './project';
import { EXIT, Refusal, section, type Classes, type Result } from './result';

/**
 * `release check`: whether the project can be released now. The judgement is that of core/releaseEvaluation.ts, with one
 * difference: that nothing changed since the last release is only listed. The check is made to be required of every pull
 * request, also of one that does not touch the ICD. A release itself still refuses it.
 */

export const CHECK_CLASSES: Classes = { failing: 'failing', unassessed: 'unassessed' };

interface Given { from: string; policy: ReleasePolicy; number: number | null }

const NOTHING_NEW = 'standing:same';
const listedOnly = (r: Reason): Reason => (r.key !== NOTHING_NEW ? r : {
  ...r, effect: 'reported', text: `Nothing to release: ${r.text.charAt(0).toLowerCase()}${r.text.slice(1).replace(/\.$/, '')}.`, mend: 'Nothing has to be done.',
});

/** What --policy names: a preset, or a file with a policy as `release-policy.json` holds one. */
export async function givenPolicy(from: string): Promise<Given> {
  if (Object.hasOwn(PRESETS, from)) return { from, policy: presetPolicy(from as PresetName, 1), number: null };
  const refuse = (why: string) => new Refusal(EXIT.invalid, `${from}: ${why}`);
  let value: unknown;
  try {
    value = JSON.parse((await readFile(from, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (e) {
    throw refuse((e as NodeJS.ErrnoException).code === 'ENOENT' ? `There is no such file, and no preset of this name. The presets are ${Object.keys(PRESETS).join(', ')}.` : `It cannot be read as a release policy: ${(e as Error).message}`);
  }
  const { policy, error } = readReleasePolicy(value);
  if (!policy) throw refuse(error!);
  return { from, policy, number: policy.number };
}

const HEADINGS: [Reason['effect'], string][] = [['blocks', 'Blocks the release'], ['accepted', 'Accepted'], ['reported', 'Listed, and does not block'], ['optional', 'Optional files that are not made']];

function runsText(runs: RunsSince): string[] {
  return section(runs.changes.length ? `How the program runs, compared with baseline ${runs.base}` : 'How the program runs', runs.changes.length ? runs.changes.map((x) => x.text) : [nothingListed(runs)]);
}

export async function releaseCheck(o: Opened, asked: string | undefined): Promise<Result> {
  const own = policyIn(o.project);
  if (own?.error !== undefined) throw new Refusal(EXIT.invalid, `${o.folder}: ${own.error}`);
  const given = asked === undefined ? undefined : await givenPolicy(asked);
  // The one of the project has been read, so this cannot be the answer that it cannot be.
  const ruling = rulingOf(o.project, given?.policy) as Numbered | undefined;
  // A preset on its own is no record of anybody, so it has no number.
  const judged = evaluateRelease(o.project, o.project, ruling && (!own && given?.number === null ? { ...ruling, number: 0 } : ruling));
  const listed = judged.reasons.map(listedOnly);
  const of = (effect: Reason['effect']) => listed.filter((r) => r.effect === effect);
  // In the order of the core, what blocks first.
  const reasons = (['blocks', 'reported', 'optional', 'accepted'] as const).flatMap(of);
  const e = { ...judged, result: of('blocks').length ? 'blocked' : 'passes', reasons };
  const nothingNew = reasons.find((r) => r.key === NOTHING_NEW);
  const blocking = of('blocks');
  const runs = runsSince(o.project);
  const sources = {
    project: own ? { number: own.policy.number, preset: own.policy.preset } : null,
    given: given ? { from: given.from, number: given.number, preset: given.policy.preset } : null,
  };
  const said = [
    !e.policy ? 'No release policy. What blocks here is what blocks a release without one.' : `Release policy: ${e.policy.preset}, number ${e.policy.number}, sha256 ${e.policy.checksum}`,
    ...(sources.project ? [`  of the project: ${sources.project.preset}, number ${sources.project.number}`] : []),
    ...(sources.given ? [`  from --policy ${sources.given.from}: ${sources.given.preset}${sources.given.number === null ? '' : `, number ${sources.given.number}`}`] : []),
    ...(e.base ? [`Compared with baseline ${e.base.label}.`] : e.policy ? ['Nothing to compare with: there is no release yet.'] : []),
    ...(nothingNew ? [nothingNew.text] : []),
  ];
  return {
    data: { ...e, ...(runs && { program: runs }), sources, summary: Object.fromEntries(HEADINGS.map(([effect]) => [effect, of(effect).length])) },
    text: [
      '', ...said,
      ...HEADINGS.flatMap(([effect, title]) => section(title, of(effect).flatMap((r) => [r.key, `  ${r.item}: ${r.text}`, ...(effect === 'blocks' ? [`  ${r.mend}`] : [])]))),
      ...(runs ? runsText(runs) : []),
      '', blocking.length ? `The release is blocked by ${plural(blocking.length, 'reason')}.` : 'Nothing blocks the release.',
    ],
    counts: { failing: blocking.filter((r) => r.nature === 'failing').length, unassessed: blocking.filter((r) => r.nature === 'unassessed').length },
  };
}
