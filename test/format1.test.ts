// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEVELS_OPEN } from '../src/core/discreteLevels';
import { realizationText } from '../src/core/sources';
import type { Project } from '../src/core/model/types';
import { formatAnswers, inWords, openFormat1, sameOrder } from './formatAnswers';
import { inWordsOfToday } from './oneWord';
import { toFiles } from './present';

/**
 * Folders as the last version of format 1 wrote them, with what it said about them. "sample" is the bundled sample,
 * "worked" has commits, a release, approvals, decisions and names of who saved what, and "messy" has references that lead
 * nowhere, names used twice, and names with odd characters or another case.
 */
const HERE = join(__dirname, 'fixtures/format1');
export const folder = (dir: string) => Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
/** Devices called "constructor" and "__proto__" got what every JavaScript object has for their earlier role. Now they have none, as they should. */
const mended = (text: string) => text.replaceAll('["function Object() { [native code] }","S"]', '["","S"]').replaceAll('["{}","S"]', '["","S"]');
/** A report names the version that made it, which is another one with every release. */
const anyVersion = (text: string) => text.replace(/(ICD Workbench) \d+\.\d+\.\d+/g, '$1 x.y.z');
/** For the same reason those two devices were listed with the signals of every message. The one message that they do receive has these. */
const RECEIVED = /^ICD-SIG-061[123568],/;
const mendedSoftware = (devices: [string, string[]][]) => devices.map(([id, lines]) => [id, ['constructor', '__proto__'].includes(id) ? lines.filter((x) => !x.startsWith('ICD-SIG-') || RECEIVED.test(x)) : lines]);
/** The warning about unmapped signals names Flight software, and leads to Fill many there (#385). The recorded answers have neither. An acceptance keeps the words that were accepted. */
const asFill = (v: unknown): unknown => {
  if (typeof v === 'string') return v.replace(/(signals are not mapped to )software\./g, '$1Flight software.');
  if (Array.isArray(v)) return v.map(asFill);
  if (!v || typeof v !== 'object' || 'reviewer' in v) return v;
  const made = Object.fromEntries(Object.entries(v).map(([key, x]) => [key, asFill(x)]));
  return made.rule === 'unmapped' && Array.isArray(made.targets) ? { ...made, targets: made.targets.map((t: object) => ({ ...t, target: { show: 'fill' } })) } : made;
};
const answers = (file: string) => {
  const was = sameOrder(JSON.parse(anyVersion(inWords(mended(readFileSync(file, 'utf8')))))) as Record<string, unknown>;
  return { ...was, checks: asFill(was.checks), software: mendedSoftware(was.software as [string, string[]][]) };
};
const answersNow = (p: ReturnType<typeof openFormat1>) => withoutLevels(withoutIncomplete(sameOrder(JSON.parse(anyVersion(JSON.stringify(formatAnswers(p))))) as Record<string, unknown>));
/** A subscription to a message that is not defined is reported since #307, which no recorded answer has. All else of the checks is compared. */
const INCOMPLETE = 'subscription-unavailable';
const withoutIncomplete = (all: Record<string, unknown>): Record<string, unknown> => {
  const checks = all.checks as { findings: { id: string; rule: string; text: string }[]; open: string[]; csv: string[]; passing: string[] };
  const mine = checks.findings.filter((f) => f.rule === INCOMPLETE);
  return { ...all, checks: { ...checks, findings: checks.findings.filter((f) => f.rule !== INCOMPLETE), open: checks.open.filter((id) => !id.startsWith(`${INCOMPLETE}:`)), csv: checks.csv.filter((line) => !mine.some((f) => line.includes(f.text.replaceAll('"', '""')))), passing: checks.passing.filter((x) => x !== 'Every subscribed message is defined') } };
};

/** The levels of a discrete are looked at since issue 408, and no folder in format 1 states them. */
const withoutLevels = (all: Record<string, unknown>): Record<string, unknown> => {
  const checks = all.checks as { unassessed: { text: string }[]; csv: string[] };
  return { ...all, checks: { ...checks, unassessed: checks.unassessed.filter((x) => !x.text.startsWith(LEVELS_OPEN)), csv: checks.csv.filter((line) => !line.includes(`"${LEVELS_OPEN}`)) } };
};

/** The error in the value came from an assumption that no real signal meets (#105). No folder in format 1 says how fast a signal can change, so none has an error now. The time between two values is now a usual and a longest one (#180), and no delay here rests on it. */
const withoutError = (answers: Record<string, unknown>) => ({
  ...answers,
  // Each line still joins the same LRU and bus, and is drawn beside others that would have covered it (#268).
  topology: JSON.parse(JSON.stringify(answers.topology, (k, x: unknown) => (['points', 'crosses'].includes(k) ? undefined : x))) as unknown,
  delays: JSON.parse(JSON.stringify(answers.delays, (k, x: unknown) => (['errorProblem', 'errorGap', 'errorProvisional', 'spacingMs'].includes(k) || (k === 'error' && 'worstCapped' in (x as object)) ? undefined : x))) as unknown,
});

/**
 * A realization went by its ID, and goes by its message and bus now (#252). Both sides are put in the words of today, so that all
 * else is compared as it was recorded. The ID, which is given beside the name now, is left out.
 */
const byName = (answers: Record<string, unknown>, p: Project): Record<string, unknown> => {
  const all = new Map(p.realizations.flatMap((r) => [r, ...r.frames].map((x) => [x.id, realizationText(p, r)])));
  const whole = p.realizations.map((r) => [`${r.id} on ${r.bus}`, realizationText(p, r)]);
  const ID = String.raw`(ICD-PHY-[\w-]+?)`;
  const say = (text: string) => whole.reduce((t, [was, now]) => t.replaceAll(was, now), text
    .replace(new RegExp(`^${ID} on (.+) has no sender\\.$`), 'It has no sender on $2.').replace(new RegExp(`^${ID} on (.+) reaches no subscriber\\.$`), 'It reaches no subscriber on $2.')
    .replace(new RegExp(` \\(${ID}\\)(?=")`, 'g'), '')
    .replace(new RegExp(`is already used by ${ID} on this bus`, 'g'), (t, id: string) => `is already used by ${all.get(id) ?? t}`)
    .replace(new RegExp(`Hz in ${ID}, slower`, 'g'), (t, id: string) => `Hz in ${all.get(id) ?? t}, slower`));
  const walk = (v: unknown, k = ''): unknown => (typeof v === 'string' ? (k === 'label' && all.get(v)) || say(v) : Array.isArray(v) ? v.map((x) => walk(x))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([key]) => key !== 'record' && (key !== 'about' || 'kind' in v)).map(([key, x]) => [key, walk(x, key)])) : v);
  // Beside its text, an issue of the routing gives the words it was accepted on now (#261). Those are compared in the checks.
  const routing = JSON.parse(JSON.stringify(walk(answers.routing), (k, x: unknown) => (k === 'evidence' ? undefined : x))) as unknown;
  return inWordsOfToday({ ...answers, checks: walk(answers.checks), routing });
};

/** Another folder and its answers, kept outside the repository, can be compared as well. */
const own = process.env.FORMAT1_FOLDER;
const cases: [string, string, string][] = [
  ...['sample', 'worked', 'messy'].map((n): [string, string, string] => [n, join(HERE, n), join(HERE, `${n}.answers.json`)]),
  ...(own && existsSync(own) ? [['own', own, `${own}.answers.json`] as [string, string, string]] : []),
];

describe.each(cases)('the %s folder in format 1', (_name, dir, file) => {
  const opened = openFormat1(folder(dir));
  const before = byName(withoutError(answers(file)), opened);
  const raw = answersNow(opened);
  const now = byName(withoutError(raw), opened);
  it('gives no error in the value', () => {
    expect(JSON.stringify(raw.delays)).not.toContain('worstCapped');
  });
  it('is compared on every kind of answer', () => {
    expect(Object.keys(now)).toEqual(Object.keys(before));
  });
  it.each(Object.keys(before))('gives the same %s', (kind) => {
    expect(now[kind]).toEqual(before[kind]);
  });
  it('gives the same of everything once it is saved in the present form and opened again', () => {
    expect(byName(withoutError(answersNow(openFormat1(toFiles(openFormat1(folder(dir)))))), opened)).toEqual(before);
  });
});
