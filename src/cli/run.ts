import { realpath } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { version } from '../../package.json';
import { CHECK_CLASSES, releaseCheck } from './check';
import { about, timing, TIMING_CLASSES, needsSince, validate, VALIDATE_CLASSES, validateSince } from './assess';
import { diff, DIFF_CLASSES, impact, IMPACT_CLASSES, sides } from './compare';
import { BLOCKS_CLASSES, blocksGenerate } from './blocks';
import { candidateOf } from '../core/baselines';
import { FINDING_RULES } from '../core/checks';
import { COVERAGE_RULES } from '../core/lostCoverage';
import { readOptions } from '../core/provenance';
import { connections, CONNECTIONS_CLASSES, EXPORT_CLASSES, exportFiles, generate, GENERATE_CLASSES, simulation } from './files';
import { govern, governUpdate } from './govern';
import { HISTORY_COMMANDS, markFor } from './history';
import { checkMerge, finishMerge, MERGE_CLASSES } from './merge';
import { namesExport, namesResolve, NAMES_CLASSES } from './names';
import { Output } from './output';
import { findBaseline, open, versionOf, type Opened } from './project';
import { EXIT, exitCode, OUTCOME, Refusal, type Classes, type ExitCode, type Result } from './result';
import { records, RECORDS_CLASSES } from './records';
import { withRequirements } from './requirements';
import { sources, SOURCES_CLASSES } from './sources';
import { verify, VERIFY_CLASSES } from './verify';

/** Goes up when a field of the JSON is removed, renamed or changes its meaning. A new field does not change it. */
export const JSON_VERSION = 1;

type Values = Record<string, string | string[] | boolean | undefined>;
interface Command {
  usage: string;
  what: string;
  options: ParseArgsOptionsConfig;
  classes: Classes;
  /** What fails when --fail-on is not given. */
  failOn: string[];
  /** Beside `failOn`, when --check is given. */
  failOnCheck?: string[];
  /** The command reads files that it is given, and takes no data folder. */
  noFolder?: boolean;
  /** With noFolder: the one thing that is named without an option. */
  one?: string;
  run: (folder: string, v: Values) => Promise<{ result: Result; opened?: Opened; version?: string }>;
}

const text = { type: 'string' } as const;
const many = { type: 'string', multiple: true } as const;
const flag = { type: 'boolean' } as const;
const one = (v: Values, name: string) => v[name] as string | undefined;
const all = (v: Values, name: string) => ((v[name] as string[] | undefined) ?? []).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
const choice = <T extends string>(v: Values, name: string, of: readonly T[], otherwise: T): T => {
  const got = one(v, name) ?? otherwise;
  if (!of.includes(got as T)) throw new Refusal(EXIT.usage, `--${name} can be ${of.join(' or ')}, not "${got}".`);
  return got as T;
};

async function outputOf(v: Values, folder: string): Promise<Output | undefined> {
  const out = one(v, 'out');
  if (out === undefined) { if (v.replace) throw new Refusal(EXIT.usage, '--replace needs --out.'); return undefined; }
  const output = new Output(out, [folder], v.replace === true);
  await output.check();
  return output;
}
const compared = async (folder: string, v: Values) => {
  const opened = await open(folder);
  const other = one(v, 'against');
  const against = other === undefined ? undefined : await open(other);
  return { opened: { ...opened, notes: [...opened.notes, ...(against?.notes ?? []).map((n) => `${other}: ${n}`)] }, sides: sides(opened, one(v, 'from'), one(v, 'to'), against) };
};
const assessed = (work: typeof validate): Command['run'] => async (folder, v) => {
  const opened = await open(folder);
  const chosen = versionOf(opened, one(v, 'baseline'));
  return { result: work(chosen), opened, version: about(chosen) };
};
const MEMBERS = ['values', 'raw'] as const;
const SIDES = { from: text, to: text, against: text };
const madeOf = (v: Values, o: Opened) => (one(v, 'baseline') === undefined ? `working copy ${o.revision}` : `baseline ${one(v, 'baseline')}`);

export const COMMANDS: Record<string, Command> = {
  validate: {
    usage: 'validate <folder> [--baseline <label>] [--since <label>]', what: 'Runs every check, as Checks does, and says which critical paths are not proven. With --since also what is no longer covered since that baseline. Holds the requirements of blocks against the requirement files', options: { baseline: text, since: text }, classes: VALIDATE_CLASSES, failOn: ['error', 'unassessed'],
    run: async (folder, v) => {
      const opened = await open(folder);
      const chosen = versionOf(opened, one(v, 'baseline'));
      const since = one(v, 'since');
      const checked = since === undefined ? validate(chosen) : validateSince(chosen, opened, since);
      return { result: await withRequirements(checked, opened, one(v, 'baseline')), opened, version: about(chosen) };
    },
  },
  timing: { usage: 'timing <folder> [--baseline <label>]', what: 'The delay of every signal to every LRU against its end-to-end limit', options: { baseline: text }, classes: TIMING_CLASSES, failOn: ['error', 'unassessed'], run: assessed(timing) },
  sources: { usage: 'sources <folder> [--baseline <label>]', what: 'Whether each LRU that needs several sources of a signal has them, also after one loss', options: { baseline: text }, classes: SOURCES_CLASSES, failOn: ['error', 'unassessed'], run: assessed(sources) },
  diff: {
    usage: 'diff <folder> [--from <label>] [--to <label>] [--against <folder>]', what: 'What changed since the last commit, a baseline or another folder', options: SIDES, classes: DIFF_CLASSES, failOn: [],
    run: async (folder, v) => { const c = await compared(folder, v); return { result: diff(c.sides), opened: c.opened }; },
  },
  impact: {
    usage: 'impact <folder> [--from <label>] [--to <label>] [--against <folder>]', what: 'Which LRUs and requirements these changes reach', options: SIDES, classes: IMPACT_CLASSES, failOn: [],
    run: async (folder, v) => { const c = await compared(folder, v); return { result: impact(c.opened, c.sides), opened: c.opened }; },
  },
  generate: {
    usage: 'generate <folder> [--baseline <label>] [--bus <name>]... [--lang c|cpp] [--members values|raw] [--drafts] [--out <folder> [--replace]]', what: 'C and C++ headers', options: { baseline: text, bus: many, lang: text, members: text, drafts: flag, out: text, replace: flag }, classes: GENERATE_CLASSES, failOn: ['not-ready'],
    run: async (folder, v) => {
      const lang = choice(v, 'lang', ['c', 'cpp', 'both'] as const, 'both');
      const wanted = { buses: (v.bus as string[] | undefined) ?? [], langs: lang === 'both' ? ['c' as const, 'cpp' as const] : [lang], mode: choice(v, 'members', MEMBERS, 'values'), drafts: v.drafts === true };
      const opened = await open(folder);
      return { result: await generate(opened, one(v, 'baseline'), wanted, await outputOf(v, folder)), opened, version: madeOf(v, opened) };
    },
  },
  'blocks generate': {
    usage: 'blocks generate <folder> --out <folder> [--baseline <label>] [--check] [--into-existing] [--no-bazel] [--no-tests]', what: 'The C++ of the software blocks. With --check nothing is written, and exit code 22 says that the folder is not what would be written', options: { baseline: text, out: text, check: flag, 'into-existing': flag, 'no-bazel': flag, 'no-tests': flag }, classes: BLOCKS_CLASSES, failOn: ['left-out'], failOnCheck: ['not-run'],
    run: async (folder, v) => {
      const out = one(v, 'out');
      if (!out) throw new Refusal(EXIT.usage, 'Name the folder for the generated files with --out.');
      const opened = await open(folder);
      const choice = { out, baseline: one(v, 'baseline'), check: v.check === true, intoExisting: v['into-existing'] === true, bazel: v['no-bazel'] !== true, tests: v['no-tests'] !== true };
      return { result: await blocksGenerate(opened, choice, version), opened, version: madeOf(v, opened) };
    },
  },
  export: {
    usage: 'export <folder> [--baseline <label>] [--without <file>]... [--option <name>=<value>]... [--database <url> --project <name> [--ca <file>]] [--out <folder> [--replace]]', what: 'The files of a release, or the reports of the working copy. With --database the manifest gets the last number of the audit history of the governed project that the folder is a copy of', options: { baseline: text, without: many, option: many, database: text, project: text, ca: text, out: text, replace: flag }, classes: EXPORT_CLASSES, failOn: [],
    run: async (folder, v) => {
      // As the rows of a manifest have them, so that the files of a release can be made again from its manifest.
      const said = Object.fromEntries(all(v, 'option').map((x) => { const at = x.indexOf('='); return at < 0 ? [x, ''] : [x.slice(0, at), x.slice(at + 1)]; }));
      const { options, wrong } = readOptions(said);
      if (wrong.length) throw new Refusal(EXIT.usage, wrong.join(' '));
      if (v.option && one(v, 'baseline') === undefined) throw new Refusal(EXIT.usage, '--option is about the files of a release, so it needs --baseline.');
      const ask = await markFor({ database: one(v, 'database'), project: one(v, 'project'), ca: one(v, 'ca'), label: one(v, 'baseline') });
      const opened = await open(folder);
      return { result: await exportFiles(opened, one(v, 'baseline'), options, all(v, 'without'), await outputOf(v, folder), ask && (() => ask(findBaseline(opened, one(v, 'baseline')!)))), opened, version: madeOf(v, opened) };
    },
  },
  records: {
    usage: 'records <folder> --against <folder>', what: 'Whether commits and releases were only added since an earlier state of the folder', options: { against: text }, classes: RECORDS_CLASSES, failOn: ['error'],
    run: async (folder, v) => {
      const other = one(v, 'against');
      if (other === undefined) throw new Refusal(EXIT.usage, 'Name the folder with the earlier state with --against.');
      const [opened, earlier] = [await open(folder), await open(other)];
      // A build that names one folder twice would find nothing wrong for ever.
      if (await realpath(folder) === await realpath(other)) throw new Refusal(EXIT.usage, 'Both are the same folder. Name a copy with the earlier state with --against.');
      return { result: records(opened, earlier), opened: { ...opened, notes: [...opened.notes, ...earlier.notes.map((n) => `${other}: ${n}`)] } };
    },
  },
  merge: {
    usage: 'merge <folder> [--choose <number>=mine|theirs]... [--accept <key>]... [--check [--commit <commit>]]', what: 'Finishes a Git merge that has stopped in the folder, by the rules of a save, and writes the files. It never runs git add or git commit. --check only reads: it holds a merge that is done against the same rules, and names what differs', options: { choose: many, accept: many, check: flag, commit: text }, classes: MERGE_CLASSES, failOn: ['differs', 'neither', 'unfit', 'unjudged'],
    run: async (folder, v) => {
      if (v.check && (v.choose || v.accept)) throw new Refusal(EXIT.usage, '--check only reads, so it takes no --choose and no --accept.');
      if (!v.check && one(v, 'commit') !== undefined) throw new Refusal(EXIT.usage, '--commit needs --check.');
      return { result: v.check ? await checkMerge(folder, one(v, 'commit')) : await finishMerge(folder, all(v, 'choose'), all(v, 'accept')) };
    },
  },
  simulation: {
    usage: 'simulation <folder> [--baseline <label>] [--lru <name>]... [--out <folder> [--replace]]', what: 'A file for simulation, SIL and HIL, of the whole system or of single LRUs', options: { baseline: text, lru: many, out: text, replace: flag }, classes: {}, failOn: [],
    run: async (folder, v) => {
      const opened = await open(folder);
      return { result: await simulation(opened, one(v, 'baseline'), (v.lru as string[] | undefined) ?? [], await outputOf(v, folder)), opened, version: madeOf(v, opened) };
    },
  },
  connections: {
    usage: 'connections <folder> --configuration <name or ID> [--baseline <label>] --out <file> [--replace]', what: 'The connection plan of one configuration', options: { configuration: text, baseline: text, out: text, replace: flag }, classes: CONNECTIONS_CLASSES, failOn: ['not-ready'],
    run: async (folder, v) => {
      const [asked, file] = [one(v, 'configuration'), one(v, 'out')];
      if (asked === undefined) throw new Refusal(EXIT.usage, 'Name the configuration with --configuration.');
      if (file === undefined) throw new Refusal(EXIT.usage, 'Name the file to write with --out.');
      const output = new Output(dirname(file), [folder], v.replace === true);
      await output.check(basename(file));
      const opened = await open(folder);
      return { result: await connections(opened, one(v, 'baseline'), asked, output, file), opened, version: madeOf(v, opened) };
    },
  },
  'names export': {
    usage: 'names export <folder> --target <key or ID> --out <file> [--replace]', what: 'The catalogue of names of one recorder', options: { target: text, out: text, replace: flag }, classes: {}, failOn: [],
    run: async (folder, v) => {
      const [asked, file] = [one(v, 'target'), one(v, 'out')];
      if (asked === undefined) throw new Refusal(EXIT.usage, 'Name the recorder with --target.');
      if (file === undefined) throw new Refusal(EXIT.usage, 'Name the file to write with --out.');
      const output = new Output(dirname(file), [folder], v.replace === true);
      await output.check(basename(file));
      const opened = await open(folder);
      return { result: await namesExport(opened, asked, output, file), opened };
    },
  },
  'names resolve': {
    usage: 'names resolve --catalogue <file> --channels <file>', what: 'Which channel of a recording each name of a catalogue stands for', options: { catalogue: text, channels: text }, classes: NAMES_CLASSES, failOn: ['unresolved'], noFolder: true,
    run: async (_, v) => {
      const [catalogue, channels] = [one(v, 'catalogue'), one(v, 'channels')];
      if (catalogue === undefined || channels === undefined) throw new Refusal(EXIT.usage, 'Name the catalogue with --catalogue and the list of channels with --channels.');
      return { result: await namesResolve(catalogue, channels) };
    },
  },
  govern: {
    usage: 'govern --project <name> --manager <account> --approval <name>... [--self-approval] --reason <text> [--check] --out <file.sql> [--replace]', what: 'The script with which an administrator of a PostgreSQL database makes a project in it governed',
    options: { project: text, manager: text, approval: many, 'self-approval': flag, reason: text, check: flag, out: text, replace: flag }, classes: {}, failOn: [], noFolder: true,
    run: async (_, v) => {
      const needed = (name: string, what: string) => { const got = one(v, name); if (!got?.trim()) throw new Refusal(EXIT.usage, `Name ${what} with --${name}.`); return got; };
      const asked = { project: needed('project', 'the project, as it is called in the database,'), manager: needed('manager', 'the account of the project manager'), required: (v.approval as string[] | undefined) ?? [], selfApproval: v['self-approval'] === true, reason: needed('reason', 'the reason'), check: v.check === true };
      const file = needed('out', 'the file to write');
      const output = new Output(dirname(file), [], v.replace === true);
      await output.check(basename(file));
      return { result: await govern(asked, output, file) };
    },
  },
  'govern update': {
    usage: 'govern update [--check] --out <file.sql> [--replace]', what: 'The script with which an administrator brings the protection of a database that has governed projects already up to date',
    options: { check: flag, out: text, replace: flag }, classes: {}, failOn: [], noFolder: true,
    run: async (_, v) => {
      const file = one(v, 'out');
      if (!file?.trim()) throw new Refusal(EXIT.usage, 'Name the file to write with --out.');
      const output = new Output(dirname(file), [], v.replace === true);
      await output.check(basename(file));
      return { result: await governUpdate(v.check === true, output, file) };
    },
  },
  ...HISTORY_COMMANDS,
  'release check': {
    usage: 'release check <folder> [--policy <file or preset>]', what: 'Whether the project can be released now, by its release policy. --policy can only make that stricter', options: { policy: text }, classes: CHECK_CLASSES, failOn: ['failing', 'unassessed'],
    run: async (folder, v) => {
      const opened = await open(folder);
      return { result: await releaseCheck(opened, one(v, 'policy')), opened, version: `committed design, revision ${candidateOf(opened.project).revision}` };
    },
  },
  'release verify': {
    usage: 'release verify <release folder> --project <folder> [--baseline <label>]', what: 'Holds exported release files against their manifest and the baseline', options: { project: text, baseline: text }, classes: VERIFY_CLASSES, failOn: ['error'],
    run: async (folder, v) => {
      const project = one(v, 'project');
      if (project === undefined) throw new Refusal(EXIT.usage, 'Name the data folder that holds the baseline with --project.');
      const opened = await open(project);
      return { result: await verify(folder, opened, one(v, 'baseline')), opened };
    },
  },
};

const COMMON = { json: flag, help: flag, version: flag, 'fail-on': many } satisfies ParseArgsOptionsConfig;

export const HELP = `icd-workbench ${version}: checks and exports the data of an ICD Workbench project. Only merge writes to the data folder.

${Object.values(COMMANDS).map((c) => `  icd-workbench ${c.usage}\n      ${c.what}. --fail-on: ${[...Object.keys(c.classes), ...(c === COMMANDS.validate ? ['rule:<name>'] : []), 'none'].join(', ')}. Default: ${c.failOn.join(',') || 'none'}${c.failOnCheck ? `, with --check also ${c.failOnCheck.join(',')}` : ''}`).join('\n')}

  --json             One JSON object in place of the text
  --fail-on <list>   What ends the command with a failure, separated by commas
  --version, --help

Rules that validate takes as rule:<name>:
${FINDING_RULES.join(', ').replace(/(.{1,100})(?: |$)/g, '  $1\n')}
And with --since, as the class coverage does for all but coverage-retired:
${COVERAGE_RULES.join(', ').replace(/(.{1,100})(?: |$)/g, '  $1\n')}
Exit codes: 0 nothing fails, 20 something fails, 21 a critical path is not assessed, 22 generated files are not what would be written,
30 the project or release cannot be used,
2 the command is not written correctly, 1 the tool itself failed or could not write a file.
`;

/** How many letters have to be added, removed or changed to make one word of the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}
/** The known name that was most likely meant, when one is close. A rule written without "rule:" is meant too. */
function meant(asked: string, known: string[]): string | undefined {
  const wanted = asked.toLowerCase();
  const prefixed = known.find((k) => k === `rule:${wanted}`);
  if (prefixed || wanted === 'rule:') return prefixed;
  // Of a rule only the name is compared, so that "rule:" does not make every short name look close.
  const found = known.filter((k) => k.startsWith('rule:') === wanted.startsWith('rule:')).map((k) => ({ k, d: distance(wanted.replace(/^rule:/, ''), k.replace(/^rule:/, '')), length: k.replace(/^rule:/, '').length }));
  const best = found.sort((x, y) => x.d - y.d)[0];
  return best && best.d <= Math.min(3, Math.floor(best.length / 3)) ? best.k : undefined;
}

function failOnOf(command: Command, v: Values): string[] {
  if (v['fail-on'] === undefined) return [...command.failOn, ...(v.check === true ? command.failOnCheck ?? [] : [])];
  const asked = all(v, 'fail-on');
  if (!asked.length || (asked.includes('none') && asked.length > 1)) throw new Refusal(EXIT.usage, '--fail-on needs a list such as error,warning, or none by itself.');
  const rules = command.classes === VALIDATE_CLASSES;
  const known = [...Object.keys(command.classes), 'none', ...(rules ? [...FINDING_RULES, ...COVERAGE_RULES].map((r) => `rule:${r}`) : [])];
  const odd = [...new Set(asked.filter((x) => !known.includes(x)))];
  if (odd.length) {
    const said = odd.map((x) => { const near = meant(x, known); return `"${x}"${near ? ` (did you mean ${near}?)` : ''}`; });
    throw new Refusal(EXIT.usage, `--fail-on does not know ${said.join(', ')} here. It knows ${[...Object.keys(command.classes), 'none'].join(', ')}${rules ? ' and rule:<name>' : ''}. See --help for ${rules ? 'the names of all rules' : 'what each command takes'}.`);
  }
  const alone = v.since === undefined ? asked.filter(needsSince) : [];
  if (alone.length) throw new Refusal(EXIT.usage, `--fail-on ${[...new Set(alone)].join(', ')} needs a baseline to compare with. Name it with --since <label>.`);
  return asked.filter((x) => x !== 'none');
}

export interface Ran { code: ExitCode; stdout: string; stderr: string }

/** Runs one command. Everything it says is in what it gives back, so that tests see what people see. */
export async function run(argv: string[]): Promise<Ran> {
  const json = argv.includes('--json');
  let name = '';
  const envelope = (code: ExitCode, more: object) => `${JSON.stringify({ format: 'icd-workbench-cli', formatVersion: JSON_VERSION, tool: version, command: name || null, exitCode: code, outcome: OUTCOME[code], ...more }, null, 2)}\n`;
  const stop = (code: ExitCode, message: string): Ran => (json ? { code, stdout: envelope(code, { error: message }), stderr: '' } : { code, stdout: '', stderr: `${message}\n` });
  try {
    if (argv.includes('--version')) return { code: EXIT.ok, stdout: `${version}\n`, stderr: '' };
    if (!argv.length || argv.includes('--help')) return { code: argv.length ? EXIT.ok : EXIT.usage, stdout: HELP, stderr: '' };
    const words = argv[0] === 'release' || argv[0] === 'names' || argv[0] === 'blocks' || (argv[0] === 'govern' && ['update', 'history', 'verify'].includes(argv[1])) ? 2 : 1;
    const asked = argv.slice(0, words).join(' ');
    const command = Object.hasOwn(COMMANDS, asked) ? COMMANDS[asked] : undefined;
    if (!command) return stop(EXIT.usage, `There is no command "${asked}". There is ${Object.keys(COMMANDS).join(', ')}. See --help.`);
    name = asked;
    let values: Values;
    let positionals: string[];
    try {
      ({ values, positionals } = parseArgs({ args: argv.slice(words), options: { ...COMMON, ...command.options }, allowPositionals: true }) as { values: Values; positionals: string[] });
    } catch (e) {
      return stop(EXIT.usage, `${(e as Error).message}\nicd-workbench ${command.usage}`);
    }
    if (positionals.length !== (command.noFolder && !command.one ? 0 : 1)) return stop(EXIT.usage, `${command.one ? `Name ${command.one}` : command.noFolder ? 'Name the files with their options' : 'Name one folder'}.\nicd-workbench ${command.usage}`);
    const failOn = failOnOf(command, values);
    const [folder] = positionals;
    const { result, opened, version: of } = await command.run(folder, values);
    const code = exitCode(result, failOn, command.classes);
    const project = opened && { project: { folder: opened.folder, revision: opened.revision, ...(of ? { version: of } : {}) } };
    if (json) return { code, stdout: envelope(code, { ...project, failOn, notes: [...(opened?.notes ?? []), ...(result.notes ?? [])], ...result.data }), stderr: '' };
    return {
      code, stderr: [...(opened?.notes ?? []), ...(result.notes ?? [])].map((n) => `Note: ${n}\n`).join(''),
      stdout: [`icd-workbench ${version}, ${name}${folder ? `: ${folder}` : ''}${of ? `, ${of}` : ''}`, ...('from' in result.data ? [`From ${String(result.data.from)} to ${String(result.data.to)}`] : []), ...result.text, `Result: ${OUTCOME[code]} (exit code ${code}).`, ''].join('\n'),
    };
  } catch (e) {
    if (e instanceof Refusal) return stop(e.code, e.message);
    return stop(EXIT.fault, `The tool failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  }
}
