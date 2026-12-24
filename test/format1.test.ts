// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatAnswers, openFormat1, sameOrder } from './formatAnswers';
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
const answers = (file: string) => {
  const was = sameOrder(JSON.parse(anyVersion(mended(readFileSync(file, 'utf8'))))) as Record<string, unknown>;
  return { ...was, software: mendedSoftware(was.software as [string, string[]][]) };
};
const answersNow = (p: ReturnType<typeof openFormat1>) => sameOrder(JSON.parse(anyVersion(JSON.stringify(formatAnswers(p))))) as Record<string, unknown>;

/** The error in the value came from an assumption that no real signal meets (#105). No folder in format 1 says how fast a signal can change, so none has an error now. The time between two values is now a usual and a longest one (#180), and no delay here rests on it. */
const withoutError = (answers: Record<string, unknown>) => ({
  ...answers,
  // Each line still joins the same LRU and bus, and is drawn beside others that would have covered it (#268).
  topology: JSON.parse(JSON.stringify(answers.topology, (k, x: unknown) => (['points', 'crosses'].includes(k) ? undefined : x))) as unknown,
  delays: JSON.parse(JSON.stringify(answers.delays, (k, x: unknown) => (['errorProblem', 'errorGap', 'errorProvisional', 'spacingMs'].includes(k) || (k === 'error' && 'worstCapped' in (x as object)) ? undefined : x))) as unknown,
});

/** Another folder and its answers, kept outside the repository, can be compared as well. */
const own = process.env.FORMAT1_FOLDER;
const cases: [string, string, string][] = [
  ...['sample', 'worked', 'messy'].map((n): [string, string, string] => [n, join(HERE, n), join(HERE, `${n}.answers.json`)]),
  ...(own && existsSync(own) ? [['own', own, `${own}.answers.json`] as [string, string, string]] : []),
];

describe.each(cases)('the %s folder in format 1', (_name, dir, file) => {
  const before = withoutError(answers(file)) as Record<string, unknown>;
  const raw = answersNow(openFormat1(folder(dir)));
  const now = withoutError(raw) as Record<string, unknown>;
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
    expect(withoutError(answersNow(openFormat1(toFiles(openFormat1(folder(dir))))))).toEqual(before);
  });
});
