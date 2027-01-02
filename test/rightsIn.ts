import type { Server } from './postgresServer';

/** What forms 3, 4 and 5 of the protection bring, for nobody but the protection itself. */
const NEW = new RegExp(String.raw`^icd_governed\.((tally|checkers|evidence)$|(${['above_by', 'faults', 'way', 'mark', 'tallied', 'unnoted', 'settle', 'authors', 'strangers', 'confirm',
  'blocking', 'checks', 'does_more', 'effective_policy', 'fields_error', 'hold_policy', 'is_checker', 'joined', 'last_release', 'name_checker', 'policy_error', 'policy_record', 'policy_refused', 'recheck_says', 'report_error', 'asks', 'has_need', 'recorded', 'needed', 'counts_errors', 'misspelled', 'takers', 'own_parts', 'unordered'].join('|')})\()`);
/** What form 4 also opens to whoever reads: a report, and three functions that ask for the right themselves. */
const TO_READERS = /^icd_governed\.(evidence$|(fitting_evidence|record_check|to_check)\()/;
const NEW_TABLES = ['tally', 'checkers', 'evidence'];
/** Two functions take more in form 4. */
const AS_CALLED = [['set_policy(bigint,text[],boolean,text,json,integer)', 'set_policy(bigint,text[],boolean,text)'], ['release(bigint,integer,text,integer,text,json,text,text,json)', 'release(bigint,integer,text,integer,text,json,text,text)']];
/**
 * The same without what forms 3, 4 and 5 of the protection make in another way for the same rights: how a policy asks for the projects that are
 * closed, and what is new and belongs to its owner alone, or is for whoever reads. A right of anybody else to one of these stays, so that it
 * is seen. One more part of a project is closed. What is left is to be the same before and after an update.
 */
export const asBefore = (lines: string[]): string[] => lines
  .filter((x) => {
    const { name = '', owner, whom, attname, what = '', tablename = '', policyname } = JSON.parse(x) as Record<string, string | undefined>;
    if (NEW_TABLES.includes(tablename) && policyname === 'seen' || NEW_TABLES.some((t) => name === `icd_governed.${t}_pkey`) || name === 'icd_governed.evidence' && what.startsWith('CREATE TRIGGER keep') || !!what?.includes('EXECUTE FUNCTION icd_governed.needed(')) return false;
    if (attname !== undefined || whom === undefined) return true;
    return !(whom === owner ? NEW.test(name) || TO_READERS.test(name) : /^icd_readers(_|$)/.test(whom) && ['SELECT', 'EXECUTE'].includes(what) && TO_READERS.test(name));
  })
  .map((x) => x.replaceAll(", 'releasePolicy'::text", ''))
  .map((x) => AS_CALLED.reduce((y, [now, then]) => y.replace(now, then), x))
  .map((x) => x.replace(/\((\w+) <> ALL \(\( SELECT icd_governed\.shut\('(\w+)'::text\) AS shut\)(?:::bigint\[\])?\)\)|\(NOT \((\w+) <@ \( SELECT icd_governed\.shut\('(\w+)'::text\) AS shut\)\)\)/g, (_, a, b, c, d) => `<${a ?? c} open for ${b ?? d}>`)).sort();

/** Who may do what in a database, a line each: owners, rights, row security, policies and triggers of both schemas. */
export async function rightsIn(s: Server): Promise<string[]> {
  const ours = `in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace)`;
  const all: unknown[] = [];
  for (const sql of [
    `select c.oid::regclass::text as name, pg_get_userbyid(c.relowner) as owner, c.relrowsecurity, c.relforcerowsecurity, a.grantee::regrole::text as whom, a.privilege_type as what, a.is_grantable from pg_class c left join lateral aclexplode(c.relacl) a on true where c.relnamespace ${ours}`,
    `select k.attrelid::regclass::text as name, k.attname, k.attacl::text as whom from pg_attribute k join pg_class c on c.oid = k.attrelid where c.relnamespace ${ours} and k.attacl is not null`,
    `select f.oid::regprocedure::text as name, pg_get_userbyid(f.proowner) as owner, f.prosecdef, f.proconfig::text as config, a.grantee::regrole::text as whom, a.privilege_type as what, a.is_grantable from pg_proc f left join lateral aclexplode(f.proacl) a on true where f.pronamespace ${ours}`,
    `select n.nspname as name, pg_get_userbyid(n.nspowner) as owner, a.grantee::regrole::text as whom, a.privilege_type as what from pg_namespace n left join lateral aclexplode(n.nspacl) a on true where n.oid ${ours}`,
    `select schemaname, tablename, policyname, permissive, cmd, qual, with_check, roles::text as roles from pg_policies`,
    `select tgrelid::regclass::text as name, pg_get_triggerdef(oid) as what, tgenabled from pg_trigger where not tgisinternal`,
  ]) all.push(...await s.sql(sql));
  return all.map((x) => JSON.stringify(x)).sort();
}
