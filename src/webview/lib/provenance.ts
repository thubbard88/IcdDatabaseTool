import { GENERATOR } from './baselines';
import type { StructMode } from './codegen';
import type { CodecChoice } from './codec/codecFiles';
import { BUILTIN_TEMPLATES, PAYLOAD_TEMPLATES } from './codeTemplates';
import type { Cell } from './csv';
import type { AlsoMake } from './releaseFiles';
import { sha256 } from './sha256';

/**
 * What the files of a release were made with, for its manifest: the version and commit of the workbench, the templates and
 * the options. With the same baseline and all of these the same, the files are the same to the byte.
 */

/** Goes up when an older version would misread the manifest. One without a number is from before this was recorded. */
export const MANIFEST_VERSION = 2;

/** Everything besides the baseline that was chosen and changes what is in the files. */
export interface ReleaseOptions extends AlsoMake { mode: StructMode }

export interface MadeWith { generator: string; commit: string; templates: Record<string, string>; options: Record<string, string> }

/** Put in by the build, see scripts/sourceCommit.mjs. */
declare const __ICD_COMMIT__: string | undefined;
const COMMIT = typeof __ICD_COMMIT__ === 'string' ? __ICD_COMMIT__ : '';

/** What each option is called in the manifest and by the command line tool. An option without a name here does not pass the type check, as verification would not know of it. */
const NAMES: Record<keyof ReleaseOptions, string> = { mode: 'members', codecs: 'codecs', simulink: 'simulink', simulation: 'simulation' };
const CODEC: Record<keyof CodecChoice, string> = { outOfRange: 'codec-out-of-range', label: 'codec-label', python: 'codec-python', wireshark: 'codec-wireshark' };
/** What each can be. The first is what it is when nothing is said. */
const OPTIONS: Record<string, string[]> = { [NAMES.mode]: ['values', 'raw'], [NAMES.codecs]: ['no', 'yes'], [CODEC.outOfRange]: ['refuse', 'clip'], [CODEC.label]: ['sent', 'number'], [CODEC.python]: ['no', 'yes'], [CODEC.wireshark]: ['no', 'yes'], [NAMES.simulink]: ['no', 'yes'], [NAMES.simulation]: ['no', 'yes'] };
export const optionsOf = ({ mode, codecs, simulink, simulation }: ReleaseOptions): Record<string, string> => ({
  [NAMES.mode]: mode, [NAMES.codecs]: codecs ? 'yes' : 'no', ...(codecs ? { [CODEC.outOfRange]: codecs.outOfRange, [CODEC.label]: codecs.label, [CODEC.python]: codecs.python ? 'yes' : 'no', [CODEC.wireshark]: codecs.wireshark ? 'yes' : 'no' } : {}), [NAMES.simulink]: simulink ? 'yes' : 'no', [NAMES.simulation]: simulation ? 'yes' : 'no',
});
/** The other way round. `wrong` says what is not known here, or has no effect. */
export function readOptions(said: Record<string, string>): { options: ReleaseOptions; wrong: string[] } {
  const of = (name: string) => (Object.hasOwn(said, name) && OPTIONS[name].includes(said[name]) ? said[name] : OPTIONS[name][0]);
  const codecs = of(NAMES.codecs) === 'yes' ? { codecs: { outOfRange: of(CODEC.outOfRange), label: of(CODEC.label), ...(of(CODEC.python) === 'yes' ? { python: true } : {}), ...(of(CODEC.wireshark) === 'yes' ? { wireshark: true } : {}) } as CodecChoice } : {};
  return {
    options: { mode: of(NAMES.mode) as StructMode, ...codecs, simulink: of(NAMES.simulink) === 'yes', simulation: of(NAMES.simulation) === 'yes' },
    wrong: Object.entries(said).flatMap(([name, value]) => (!Object.hasOwn(OPTIONS, name) ? [`There is no option ${name}. There is ${Object.keys(OPTIONS).join(', ')}.`]
      : !OPTIONS[name].includes(value) ? [`The option ${name} can be ${OPTIONS[name].join(' or ')}, not "${value}".`]
        : name.startsWith('codec-') && !codecs.codecs ? [`The option ${name} needs codecs=yes.`] : [])),
  };
}
/** The files the templates are in would have these names. Those for shared payloads cannot be chosen, so they have none on the screen. */
const templates = () => [...BUILTIN_TEMPLATES.map((t) => [t.name, t.text]), ['payloads_c.h.j2', PAYLOAD_TEMPLATES.c], ['payloads_cpp.hpp.j2', PAYLOAD_TEMPLATES.cpp]];

export const madeWith = (o: ReleaseOptions): MadeWith => ({
  generator: GENERATOR, commit: COMMIT || 'not known', templates: Object.fromEntries(templates().map(([name, text]) => [name, sha256(text)])), options: optionsOf(o),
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
