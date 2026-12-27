import type { Server } from '../postgresServer';

/**
 * What the catalogs of a server say about the two schemas of ICD Workbench: who owns what, who may do what, and what runs by itself.
 * Read by the record of what is installed (installed.test.ts) and by the list of objects in docs/design/governed-security.md.
 */

/** Something in a schema, with who holds which right on it beside its owner. "public" is everybody. */
interface Held { name: string; owner: string; grants: string[] }
export interface TableInfo extends Held { schema: string; kind: string; rowSecurity: boolean; forced: boolean; options: string[]; columns: string[]; constraints: string[]; indexes: string[] }
export interface PolicyInfo { table: string; name: string; command: string; permissive: boolean; roles: string; using: string | null; check: string | null }
export interface TriggerInfo { table: string; name: string; enabled: string; definition: string }
export interface FunctionInfo extends Held { schema: string; plain: string; returns: string; language: string; volatility: string; definer: boolean; settings: string[]; body: string; sum: string }
export interface Catalogue {
  roles: { name: string; can: string[]; memberOf: string[] }[];
  schemas: Held[];
  tables: TableInfo[];
  policies: PolicyInfo[];
  triggers: TriggerInfo[];
  functions: FunctionInfo[];
  /** Rights that things made later would get by themselves. */
  defaults: string[];
  /** Rights to a single column. */
  columnRights: string[];
}

const SPACES = `('icd_workbench', 'icd_governed')`;
/** A right that holds without having been given, as to call a function, is in it too: the server then keeps no list. */
const grants = (acl: string, kind: string, owner: string) => `(select coalesce(array_agg(w || ': ' || p order by w collate "C"), '{}') from (
  select case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end as w, string_agg(a.privilege_type || case when a.is_grantable then ' (and may give it)' else '' end, ', ' order by a.privilege_type collate "C") as p
  from aclexplode(coalesce(${acl}, acldefault('${kind}', ${owner}))) a where a.grantee <> ${owner} group by 1) g)`;

/** `as`: how the roles are called here. Roles belong to the whole server, where other tests have theirs at the same time. */
export async function catalogueOf(s: Server, as = (role: string) => role): Promise<Catalogue> {
  const read = async <T>(sql: string) => (await s.sql(sql)).map((r) => r.x as T);
  return {
    roles: await read(`select json_build_object('name', r.rolname, 'can', array_remove(array[case when r.rolcanlogin then 'sign in' end, case when r.rolsuper then 'superuser' end, case when r.rolbypassrls then 'pass row security' end,
        case when r.rolcreaterole then 'create roles' end, case when r.rolcreatedb then 'create databases' end, case when r.rolreplication then 'replicate' end], null),
        'memberOf', (select coalesce(array_agg(g.rolname::text order by g.rolname), '{}') from pg_auth_members m join pg_roles g on g.oid = m.roleid where m.member = r.oid)) as x
      from pg_roles r where r.rolname in (${['icd_members', 'icd_owner', 'icd_readers'].map((x) => `'${as(x)}'`).join(', ')}) order by r.rolname`),
    schemas: await read(`select json_build_object('name', n.nspname, 'owner', pg_get_userbyid(n.nspowner), 'grants', ${grants('n.nspacl', 'n', 'n.nspowner')}) as x from pg_namespace n where n.nspname in ${SPACES} order by n.nspname`),
    tables: await read(`select json_build_object('schema', n.nspname, 'name', c.relname, 'owner', pg_get_userbyid(c.relowner), 'kind', case c.relkind when 'r' then 'table' when 'v' then 'view' when 'S' then 'sequence' else c.relkind::text end,
        'rowSecurity', c.relrowsecurity, 'forced', c.relforcerowsecurity, 'options', coalesce(c.reloptions, '{}'), 'grants', ${grants('c.relacl', 'r', 'c.relowner')},
        'columns', (select coalesce(array_agg(format('%s %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod), case when a.attnotnull then ' not null' else '' end,
          case when a.attgenerated <> '' then ' made: ' || pg_get_expr(d.adbin, d.adrelid) when a.attidentity <> '' then ' numbered' when d.oid is not null then ' default ' || pg_get_expr(d.adbin, d.adrelid) else '' end) order by a.attnum), '{}')
          from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and c.relkind <> 'S'),
        'constraints', (select coalesce(array_agg(pg_get_constraintdef(k.oid) order by k.conname), '{}') from pg_constraint k where k.conrelid = c.oid and k.contype <> 'n'),
        'indexes', (select coalesce(array_agg(pg_get_indexdef(i.indexrelid) order by i.indexrelid::regclass::text), '{}') from pg_index i where i.indrelid = c.oid)) as x
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SPACES} and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') order by n.nspname, c.relkind, c.relname`),
    policies: await read(`select json_build_object('table', n.nspname || '.' || c.relname, 'name', l.polname, 'command', case l.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'all' end, 'permissive', l.polpermissive,
        'roles', (select string_agg(case when o = 0 then 'public' else pg_get_userbyid(o)::text end, ', ') from unnest(l.polroles) o), 'using', pg_get_expr(l.polqual, l.polrelid), 'check', pg_get_expr(l.polwithcheck, l.polrelid)) as x
      from pg_policy l join pg_class c on c.oid = l.polrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SPACES} order by n.nspname, c.relname, l.polname`),
    triggers: await read(`select json_build_object('table', n.nspname || '.' || c.relname, 'name', t.tgname, 'enabled', case t.tgenabled when 'O' then 'on' when 'D' then 'off' else t.tgenabled::text end, 'definition', pg_get_triggerdef(t.oid)) as x
      from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SPACES} and not t.tgisinternal order by n.nspname, c.relname, t.tgname`),
    functions: await read(`select json_build_object('schema', n.nspname, 'plain', f.proname, 'name', format('%s(%s)', f.proname, pg_get_function_identity_arguments(f.oid)), 'owner', pg_get_userbyid(f.proowner), 'returns', pg_get_function_result(f.oid),
        'language', l.lanname, 'volatility', case f.provolatile when 'i' then 'immutable' when 's' then 'stable' else 'volatile' end, 'definer', f.prosecdef, 'settings', coalesce(f.proconfig, '{}'), 'grants', ${grants('f.proacl', 'f', 'f.proowner')},
        'body', f.prosrc, 'sum', encode(sha256(convert_to(pg_get_functiondef(f.oid), 'UTF8')), 'hex')) as x
      from pg_proc f join pg_namespace n on n.oid = f.pronamespace join pg_language l on l.oid = f.prolang where n.nspname in ${SPACES} order by n.nspname, f.proname, pg_get_function_identity_arguments(f.oid)`),
    defaults: await read(`select format('%s in %s for %s: %s', pg_get_userbyid(d.defaclrole), coalesce(n.nspname, 'every schema'), d.defaclobjtype, d.defaclacl) as x from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace order by 1`),
    columnRights: await read(`select format('%s.%s.%s: %s', n.nspname, c.relname, a.attname, a.attacl) as x from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SPACES} and a.attacl is not null order by 1`),
  };
}

/** The same as text, a line for each thing, so that a change of it can be read. */
export function asText(c: Catalogue): string {
  const list = (x: string[]) => (x.length ? x.join('; ') : 'nobody else');
  const part = (head: string, lines: string[]) => [`## ${head}`, '', ...(lines.length ? lines : ['(none)']), ''];
  return [
    ...part('Roles', c.roles.map((r) => `${r.name}: ${r.can.join(', ') || 'can do nothing by itself'}; belongs to ${r.memberOf.join(', ') || 'none'}`)),
    ...part('Schemas', c.schemas.map((x) => `${x.name}: owner ${x.owner}; ${list(x.grants)}`)),
    ...part('Tables, views and sequences', c.tables.flatMap((t) => [
      `${t.kind} ${t.schema}.${t.name}: owner ${t.owner}; ${t.kind === 'table' ? `row security ${t.rowSecurity ? 'on' : 'OFF'}${t.forced ? ', forced' : ''}; ` : ''}${t.options.length ? `${t.options.join(', ')}; ` : ''}${list(t.grants)}`,
      ...(t.kind === 'view' ? [] : [...t.columns, ...t.constraints, ...t.indexes].map((x) => `  ${x}`)),
    ])),
    ...part('Rights to single columns', c.columnRights),
    ...part('Default rights', c.defaults),
    ...part('Policies', c.policies.map((p) => `${p.table} ${p.name}: ${p.permissive ? '' : 'restrictive, '}${p.command}, for ${p.roles}${p.using === null ? '' : `\n  using ${p.using}`}${p.check === null ? '' : `\n  check ${p.check}`}`)),
    ...part('Triggers', c.triggers.map((t) => `${t.table} ${t.name}, ${t.enabled}\n  ${t.definition}`)),
    // The text of each is in the SQL beside this file. The sum shows that it is that one.
    ...part('Functions', c.functions.map((f) => `${f.schema}.${f.name} returns ${f.returns}\n  ${f.language}, ${f.volatility}, ${f.definer ? 'as its owner' : 'as the caller'}; ${f.settings.join(', ') || 'no path of its own'}; owner ${f.owner}; ${list(f.grants)}\n  sha256 ${f.sum}`)),
  ].join('\n');
}
