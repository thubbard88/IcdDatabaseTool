import type { Server } from './postgresServer';

/**
 * The same without what form 3 of the protection makes in another way for the same rights: how a policy asks for the projects that are
 * closed, and two functions that nobody but the protection calls. What is left is to be the same before and after an update.
 */
export const asBefore3 = (lines: string[]): string[] => lines.filter((x) => !/"icd_governed\.(above_by|faults)\(/.test(x))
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
