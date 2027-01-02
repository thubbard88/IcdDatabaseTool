import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Catalogue, FunctionInfo } from './catalogue';

/**
 * The list of objects in docs/design/governed-security.md, made from what the catalogs of a server say. Only what each is for is written
 * by hand, here. An object without a word about it, or a word about an object that is gone, is an error.
 */

const FOR: Record<string, string> = {
  // Roles
  icd_owner: 'Owns both schemas and all in them. Nobody signs in as it. The functions for users run as it.',
  icd_readers: 'For whoever reads, approves, releases or manages. Reads the tables and calls the functions.',
  icd_members: 'For whoever edits. May also write to the tables of the workbench, where row security and wrote() say what goes.',
  // Tables
  'table meta': 'The form of the protection, and the sum over it that protect() left.',
  'table projects': 'One row for each governed project: the last commit, the rules, and how many events there are.',
  'table rights': 'Who holds which right in which project, by the name and the number of the account.',
  'table events': 'What happened, with a sum over each event and the one before.',
  'table refused': 'What was refused to somebody with a right in the project.',
  'table contributors': 'Who wrote to the working copy since a commit held all of it.',
  'table tally': 'What the design in the working copy of each project adds up to, as far as wrote() saw its changes.',
  'table checkers': 'The accounts that the administrator named as checkers, for the whole database, and when each was last here.',
  'table evidence': 'The report of each second check, to the letter. The event of the same number says what it is about.',
  'sequence refused_number_seq': 'Numbers the refusals.',
  // Functions
  above: 'Whether an account is above the rules: whether above_by() says anything.',
  above_by: 'By what an account is above the rules, itself or by a role that it may take on, in words.',
  authors: 'The authors of what the next release would add, with the accounts that an administrator named for them.',
  confirm: 'Says whose account here a recorded author is. It adds authors, and takes none away.',
  strangers: 'The authors that no account here has the name and the number of, as long as nobody has said whose they are.',
  approve: 'Gives an approval for the committed design.',
  asks: 'The names for what a design and the changes of a commit hold.',
  has_need: 'Whether a project holds what a name in its needs stands for.',
  recorded: 'Whether a record of the project holds that.',
  needed: 'Trigger: when a transaction ends, holds what a project needs by name and what is in it to each other.',
  are_roles: 'Whether a list of approvals can be a rule.',
  blocking: 'What blocks a release by a report, in words.',
  counts_errors: 'Whether what the checks found counts an error.',
  misspelled: 'The first number in a value that the workbench would write in another way.',
  takers: 'Who else can take on an account, and by which roles.',
  checks: 'Each second check of a project: whether it is about the project as it is now, and whether it counts.',
  does_more: 'What an account can do beside checking, in words.',
  effective_policy: 'What a release is judged by: the release policy with the approvals that are asked for.',
  fields_error: 'What a record in a release policy has too much or too little.',
  fitting_evidence: 'The newest second check of the project as it is now, where it counts.',
  hold_policy: 'Writes the release policy where the workbench reads it.',
  is_checker: 'Whether an account, by name and number, was named as a checker.',
  joined: 'A record with the fields of another behind its own.',
  last_release: 'The label and the checksum of the last release.',
  name_checker: 'Names an account as a checker for the whole database, or ends that.',
  policy_error: 'Why a release policy cannot be read, in the words of the program.',
  policy_record: 'A release policy as it is kept, with the number of the rules.',
  policy_refused: 'What a governed project does not take in a release policy.',
  recheck_says: 'Why the second check does not let a project be released.',
  record_check: 'Records what a checker found, passed or not.',
  report_error: 'Why a report is not about the project as it is now.',
  to_check: 'The projects that ask for the check of an account, and notes that it was here.',
  blank: 'Whether a text holds nothing that people see.',
  canonical: 'A value as the text that the checksum is made of.',
  checksum: 'The checksum of a design, as the workbench works it out.',
  commit: 'Commits a design, with its authors.',
  counting: 'The approvals that count now.',
  decide: 'Accepts a warning, or takes that back.',
  enter: 'The lock on a project, for an account with a right in it.',
  faults: 'What is wrong with the setup, in words, for the administrator.',
  fits: 'Whether a value has a shape.',
  own_parts: 'Whether the parts of a block of software, or of a type, have IDs that begin with that of what they are in.',
  unordered: 'Whether the software of a design is in another order than the workbench keeps it in, or an empty list.',
  govern: 'Makes a project governed, and seals the earlier records.',
  holds: 'Whether an account, by name and number, has a right.',
  is_author: 'Whether an account wrote any of what the next release would add.',
  is_design: 'Whether a value is a whole design.',
  keep: 'Trigger: refuses each change of a record that stays.',
  look: 'A text as people see it, to find two that look the same.',
  mark: 'A row of the design as a number, for the sum in tally.',
  may: 'Whether the account that signed in has a right. Never without proof of who it is.',
  problems: 'The same as faults(), for an account with a right in the project.',
  protect: 'Sets up owners, row security, policies, triggers and rights, and keeps the sum over them.',
  put_part: 'Writes a part of a project that is closed to users.',
  readable: 'Whether a value can be kept and has a shape.',
  record: 'Adds an event with its sum.',
  refuse: 'Ends an act, so that what it did and its lock are undone.',
  refused_act: 'Writes a refusal down and gives the answer.',
  release: 'Releases what is committed.',
  revoke_approval: 'Takes an approval back.',
  saved: 'Trigger: a governed project keeps its name and form, and the server fills in who saved.',
  set_policy: 'Changes which approvals are needed, whether people may approve their own work, and the release policy.',
  set_right: 'Gives a right in a project, or takes it away.',
  settle: 'Names the accounts that may have made edits which nobody is noted for.',
  shape: 'One sum over all that the protection rests on.',
  shapes: 'The checks of the program, as data.',
  shut: 'The numbers of projects that are closed to the account, as ranges. The policies ask it.',
  signed: 'Puts the account and the time of the server on a record.',
  sound: 'Whether a value can be kept: no key twice, no number that the program cannot hold, not too deep.',
  standing: 'How a project stands for the account that asks.',
  structure: 'What a schema is made of, a line for each thing.',
  sum_of: 'The SHA-256 of a text.',
  take: 'The lock on a project, and the number of the next event.',
  tallied: 'What the design in the working copy adds up to now.',
  too_deep: 'Whether a value is nested too deep, for the words of a refusal.',
  twice: 'An LRU that is in the working copy twice.',
  unnoted: 'Whether the design in the working copy holds an edit that nobody is noted for.',
  unreadable: 'The first thing in a project that the workbench could not read.',
  verify: 'Works out every sum again and says what does not fit.',
  visible: 'Whether people can read a name and tell it from another.',
  way: 'By which roles, and by whom, an account came by a role.',
  working: 'The design in the working copy.',
  wrote: 'Trigger: after each statement of a user, checks the right, closes the records, notes the author, and counts the change.',
  // Policies and triggers, by name
  'policy seen': 'Which rows an account sees.',
  'policy added': 'Which rows it may add.',
  'policy changed': 'Which rows it may change, and to what.',
  'policy removed': 'Which rows it may remove.',
  'trigger keep': 'Records are not changed or removed.',
  'trigger keep_all': 'No table is emptied.',
  'trigger saved': 'The row of the project itself.',
  'trigger wrote_new': 'After rows were added by a user.',
  'trigger wrote_change': 'After rows were changed by a user.',
  'trigger wrote_gone': 'After rows were removed by a user.',
  'trigger needs_named': 'When a user changed the names of what a project needs.',
  'trigger needs_shared_hardware': 'When a user wrote hardware that several LRUs share, or that an LRU has it from there.',
  'trigger needs_software_blocks': 'When a user wrote software as blocks, or where it is drawn.',
  'trigger needs_sources': 'When a user wrote how many sources an LRU needs.',
  'trigger needs_supplier_source': 'When a user wrote the record of a sheet of a supplier.',
};

const MODULES = join(__dirname, '../../src/storage/protection');
/** The modules, and the file that puts them together. */
export const moduleFiles = (): Map<string, string> => new Map([...readdirSync(MODULES).filter((f) => f.endsWith('.ts')).sort().map((f): [string, string] => [f, readFileSync(join(MODULES, f), 'utf8')]),
  ['postgresProtection.ts', readFileSync(join(MODULES, '../postgresProtection.ts'), 'utf8')]]);

const uses = (body: string, names: Set<string>, own: string) => [...new Set([...body.matchAll(/icd_governed\.(\w+)/g)].map((m) => m[1]).filter((x) => names.has(x) && x !== own))].sort();
/** A name of the workbench's schema in the text of a function. Where the name of the table is put in when it runs, `%I` stands for it. */
const tables = (body: string) => [...new Set([...body.matchAll(/icd_workbench\.(%I|\w+)/g)].map((m) => (m[1] === '%I' ? 'each table' : m[1])))].sort();
const row = (cells: string[]) => `| ${cells.map((c) => c.replaceAll('|', '\\|') || ' ').join(' | ')} |`;
const table = (heads: string[], rows: string[][]) => [row(heads), `|${heads.map(() => '---').join('|')}|`, ...rows.map(row)].join('\n');
const code = (x: string[]) => x.map((y) => `\`${y}\``).join(', ');

export function objectsAsText(c: Catalogue): string {
  const left = new Set(Object.keys(FOR));
  const purpose = (key: string) => { if (!FOR[key]) throw new Error(`Say in test/governed/objects.ts what "${key}" is for.`); left.delete(key); return FOR[key]; };
  const files = moduleFiles();
  const moduleOf = (kind: string, name: string) => {
    const found = [...files].filter(([, text]) => new RegExp(`(?:create|\\$\\{verb\\}) ${kind} icd_governed\\.${name}\\b *\\(`).test(text)).map(([f]) => f);
    if (found.length !== 1) throw new Error(`${kind} ${name} is made in ${found.length} modules.`);
    return `\`${found[0]}\``;
  };
  const mine = c.tables.filter((t) => t.schema === 'icd_governed');
  const names = new Set([...c.functions.map((f) => f.plain), ...mine.map((t) => t.name)]);
  const caller = (f: FunctionInfo) => {
    if (f.returns === 'trigger') return 'triggers only';
    if (f.grants.some((g) => g.startsWith('public:'))) return 'everybody';
    return f.grants.length ? f.grants.map((g) => `\`${g.split(':')[0]}\``).join(', ') : ['protect', 'govern', 'faults', 'settle', 'confirm', 'name_checker'].includes(f.plain) ? 'the administrator' : 'the protection itself';
  };
  /** Tables that share a set of policies or triggers, in words. */
  const grouped = <T extends { table: string }>(all: T[], key: (x: T) => string) => {
    const by = new Map<string, string[]>();
    for (const x of all) by.set(key(x), [...(by.get(key(x)) ?? []), x.table.replace('icd_workbench.', '')]);
    return [...by].map(([k, t]) => [k, t.length > 8 ? `${t.length} tables` : code(t)] as const);
  };
  const owners = [...new Set([...c.schemas, ...c.tables, ...c.functions].map((x) => x.owner))];
  const theirs = c.tables.filter((t) => t.schema === 'icd_workbench');
  const grantsOf = (kind: string) => grouped(theirs.filter((t) => t.kind === kind).map((t) => ({ ...t, table: t.name })), (t) => t.grants.join('; ')).map(([g, t]) => [`${kind === 'view' ? 'Views' : 'Tables'}: ${t}`, g]);
  const text = [
    `Owner of all ${c.functions.length} functions, of all tables and views, and of both schemas: ${code(owners)}.`,
    '', '#### Roles', '',
    table(['Role', 'What for', 'By itself', 'Belongs to'], c.roles.map((r) => [`\`${r.name}\``, purpose(r.name), r.can.join(', ') || 'cannot even sign in', r.memberOf.length ? code(r.memberOf) : 'none'])),
    '', '#### Tables of the protection', '',
    table(['Table', 'What for', 'Rights beside the owner', 'Leads to', 'Module'], mine.map((t) => [`\`${t.name}\``, purpose(`${t.kind} ${t.name}`), t.grants.join('; ') || 'none', code([...new Set(t.constraints.flatMap((k) => [...k.matchAll(/REFERENCES (?:icd_governed\.)?([\w.]+)/g)].map((m) => m[1])))]), t.kind === 'table' ? moduleOf('table', t.name) : 'made with `refused`'])),
    '', '#### Rights to the schema of the workbench', '',
    table(['What', 'Rights beside the owner'], [...c.schemas.map((x) => [`Schema \`${x.name}\``, x.grants.join('; ')]), ...grantsOf('table'), ...grantsOf('view')]),
    '', '#### Functions', '',
    '"As" says with whose rights a function runs: those of its owner, or of whoever calls it. "Uses" is what its text names: in `icd_governed`, and after the arrow in `icd_workbench`.', '',
    table(['Function', 'What for', 'Who may call it', 'As', 'Uses', 'Module'], c.functions.map((f) => [`\`${f.plain}\``, purpose(f.plain), caller(f), f.definer ? 'owner' : 'caller',
      [code(uses(f.body, names, f.plain)), code(tables(f.body))].map((x, i) => (i && x ? `→ ${x}` : x)).filter(Boolean).join(' ').replaceAll('`each table`', 'each table'), moduleOf('function', f.plain)])),
    '', '#### Policies', '',
    table(['Policy', 'What for', 'On'], [...new Set(c.policies.map((p) => p.name))].sort().map((name) => { const all = c.policies.filter((p) => p.name === name); return [`\`${name}\``, purpose(`policy ${name}`), `${all[0].command}: ${all.length} tables`]; })),
    '', '#### Triggers', '',
    table(['Trigger', 'What for', 'Calls', 'On'], [...new Set(c.triggers.map((t) => t.name))].sort().flatMap((name) => grouped(c.triggers.filter((t) => t.name === name), (t) => /EXECUTE FUNCTION icd_governed\.(.*)$/.exec(t.definition)![1]).map(([call, on]) => [`\`${name}\``, purpose(`trigger ${name}`), `\`${call}\``, on]))),
  ].join('\n');
  if (left.size) throw new Error(`These are not there any more: ${[...left].join(', ')}. Take them out of test/governed/objects.ts.`);
  return text;
}
