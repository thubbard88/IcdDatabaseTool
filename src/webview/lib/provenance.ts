import { GENERATOR } from './baselines';
import type { StructMode } from './codegen';
import { BUILTIN_TEMPLATES } from './codeTemplates';
import type { Cell } from './csv';
import { sha256 } from './sha256';

/**
 * What the files of a release were made with, for its manifest: the version and commit of the workbench, the templates and
 * the options. With the same baseline and all of these the same, the files are the same to the byte.
 */

/** Goes up when an older version would misread the manifest. One without a number is from before this was recorded. */
export const MANIFEST_VERSION = 2;

/** Everything besides the baseline that was chosen and changes what is in the files. */
export interface ReleaseOptions { mode: StructMode }

export interface MadeWith { generator: string; commit: string; templates: Record<string, string>; options: Record<string, string> }

/** Put in by the build, see scripts/sourceCommit.mjs. */
declare const __ICD_COMMIT__: string | undefined;
const COMMIT = typeof __ICD_COMMIT__ === 'string' ? __ICD_COMMIT__ : '';

export const optionsOf = ({ mode }: ReleaseOptions): Record<string, string> => ({ members: mode });
export const madeWith = (o: ReleaseOptions): MadeWith => ({
  generator: GENERATOR, commit: COMMIT || 'not known', templates: Object.fromEntries(BUILTIN_TEMPLATES.map((t) => [t.name, sha256(t.text)])), options: optionsOf(o),
});

const [VERSION, GENERATED, SOURCE, TEMPLATE, OPTION, PACKAGE] = ['# Manifest version', '# Files made by', '# Source commit', '# Template', '# Option', '# Package'];
export const packageText = (skipped: number) => (skipped ? `not complete, ${skipped} skipped` : 'complete');

export const provenanceRows = (m: MadeWith, skipped: number): Cell[][] => [
  [VERSION, String(MANIFEST_VERSION)], [GENERATED, m.generator], [SOURCE, m.commit],
  ...Object.entries(m.templates).map(([name, sum]) => [TEMPLATE, name, sum]), ...Object.entries(m.options).map(([name, value]) => [OPTION, name, value]),
  [PACKAGE, packageText(skipped)],
];

/** The same from the rows of a manifest. `made` is undefined for one from before this was recorded. */
export function readProvenance(rows: string[][]): { version: number; made?: MadeWith; package?: string } {
  const value = (name: string) => rows.find((r) => r[0] === name)?.[1] ?? '';
  const pairs = (name: string) => Object.fromEntries(rows.filter((r) => r[0] === name).map(([, key = '', text = '']) => [key, text]));
  if (!rows.some((r) => r[0] === VERSION)) return { version: 1 };
  return { version: Number(value(VERSION)), made: { generator: value(GENERATED), commit: value(SOURCE), templates: pairs(TEMPLATE), options: pairs(OPTION) }, package: value(PACKAGE) };
}

/** What about this program is not as it was for `then`, in words. Empty when it makes the same files from the same baseline. */
export function otherwise(then: MadeWith, now: MadeWith): string[] {
  const names = [...new Set([...Object.keys(then.templates), ...Object.keys(now.templates)])].sort();
  const certain = /^[0-9a-f]{40,64}$/;
  return [
    ...(then.generator !== now.generator ? [`It was made by ${then.generator || 'an unnamed program'}, and this is ${now.generator}.`] : []),
    ...(!certain.test(then.commit) || !certain.test(now.commit) ? [`The exact source is not certain: commit ${then.commit || 'not known'} then, ${now.commit} here.`] : then.commit !== now.commit ? [`It was made from commit ${then.commit}, and this from ${now.commit}.`] : []),
    ...names.filter((n) => then.templates[n] !== now.templates[n]).map((n) => `The template ${n} is another one.`),
    ...Object.entries(then.options).filter(([name, value]) => now.options[name] !== value).map(([name, value]) => `The option ${name} was ${value || 'empty'}, which is not known here.`),
  ];
}
