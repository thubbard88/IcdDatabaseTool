import { SCHEMA, STEPS, TABLES, TABLES_FORMAT } from '../postgresTables';
import { STRANGERS } from './movedAccounts';
import { GOVERNED, GRANTED, type Verb } from './common';
import { CHECKER_FAULTS } from './evidence';

/**
 * Is the database what it has to be? Whether the tables are as ICD Workbench makes them, whether everything belongs to icd_owner, and
 * whether the protection is still as it was set up. An installation and an upgrade stop where it is not, and approvals and releases are
 * refused.
 */

/** The tables of today, made beside those that are there. */
const REFERENCE = STEPS.join('\n').replaceAll(SCHEMA, 'icd_expected');

/** In a `do` block, with `bad text` declared: whether the protection that is there, and the tables, are out of reach of everybody else. Looks at the catalogs of the server only. */
export const LOOK_AT_OWNERS = `select format('%s belongs to %s', x.name, pg_get_userbyid(x.owner)) into bad from (
      select 'the schema ' || nspname as name, nspowner as owner from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed')
      union all select c.oid::regclass::text, c.relowner from pg_catalog.pg_class c where c.relnamespace in (to_regnamespace('icd_workbench'), to_regnamespace('icd_governed'))
      union all select f.oid::regprocedure::text, f.proowner from pg_catalog.pg_proc f where f.pronamespace in (to_regnamespace('icd_workbench'), to_regnamespace('icd_governed'))) x
    where pg_get_userbyid(x.owner) <> 'icd_owner' order by x.name not like 'the schema %', x.name limit 1;
  if bad is not null then raise exception 'There is a schema icd_governed, but % instead of icd_owner. So this is not the protection as ICD Workbench makes it. Nothing in it was run. Find out who made it. Nothing was changed.', bad; end if;`;
/** All that the tables of today consist of, to hold on to by name. */
export const HELD = ['meta', 'projects', 'project_parts', ...Object.values(TABLES).map((t) => t.table), 'integration_records', 'message_signals', 'routing', 'ports', 'frames', 'frame_fields', 'published_messages'].map((t) => `${SCHEMA}.${t}`).join(', ');
/** The tables of the protection itself. */
export const GOVERNED_TABLES = ['meta', 'projects', 'rights', 'events', 'refused', 'contributors'].map((t) => `${GOVERNED}.${t}`).join(', ');

/** What a schema is made of, as lines to compare. */
export const STRUCTURE = String.raw`-- What the tables of a schema are made of, a line for each thing. Whoever owned them may have left something on them that runs with the
-- rights of the owner, shows rows of their own, or stops a change: so everything counts that is not part of ICD Workbench.
create function icd_governed.structure(space text) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp set quote_all_identifiers = off as $$
  with n as (select oid from pg_catalog.pg_namespace where nspname = space), c as (select * from pg_catalog.pg_class where relnamespace in (select oid from n)),
  lines as (
    select format('relation %s of kind %s %s %s %s', relname, relkind, relpersistence, relreplident, (select amname from pg_catalog.pg_am a where a.oid = relam)) || case when relforcerowsecurity then ', row security forced' else '' end || case when relispartition then ', a partition' else '' end as x from c
    union all select format('column %s.%s %s %s%s%s %s %s', c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated, a.attcollation::regcollation, pg_get_expr(d.adbin, d.adrelid))
      from c join pg_catalog.pg_attribute a on a.attrelid = c.oid left join pg_catalog.pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum where c.relkind <> 'i' and a.attnum > 0 and not a.attisdropped
    -- On either side: a key of another table can keep rows here from being removed. Those of the protection itself are left out.
    union all select format('constraint %s of %s: %s', k.conname, k.conrelid::regclass, pg_get_constraintdef(k.oid)) from pg_catalog.pg_constraint k join pg_catalog.pg_class r on r.oid = k.conrelid
      where (k.conrelid in (select oid from c) or k.confrelid in (select oid from c)) and k.contype <> 'n' and (r.relnamespace in (select oid from n) or r.relnamespace is distinct from to_regnamespace('icd_governed'))
    union all select format('index %s %s', pg_get_indexdef(i.indexrelid), i.indisvalid) from pg_catalog.pg_index i where i.indrelid in (select oid from c)
    union all select format('table %s that inherits from %s', i.inhrelid::regclass, i.inhparent::regclass) from pg_catalog.pg_inherits i where i.inhrelid in (select oid from c) or i.inhparent in (select oid from c)
    union all select format('statistics %s', x.stxname) from pg_catalog.pg_statistic_ext x where x.stxrelid in (select oid from c)
    union all select format('rule %s of %s', w.rulename, w.ev_class::regclass) from pg_catalog.pg_rewrite w where w.ev_class in (select oid from c) and w.rulename <> '_RETURN'
    union all select format('view %s: %s', c.relname, pg_get_viewdef(c.oid)) from c where c.relkind in ('v', 'm')
    union all select format('publication %s', b.pubname) from pg_catalog.pg_publication b where b.oid in (select prpubid from pg_catalog.pg_publication_rel where prrelid in (select oid from c) union select pnpubid from pg_catalog.pg_publication_namespace where pnnspid in (select oid from n))
    union all select format('function %s', f.oid::regprocedure) from pg_catalog.pg_proc f where f.pronamespace in (select oid from n)
    union all select format('type %s', y.typname) from pg_catalog.pg_type y where y.typnamespace in (select oid from n) and y.typrelid = 0 and y.typcategory <> 'A'
    union all select format('operator %s', o.oid::regoperator) from pg_catalog.pg_operator o where o.oprnamespace in (select oid from n)
    union all select format('operator class %s', o.opcname) from pg_catalog.pg_opclass o where o.opcnamespace in (select oid from n)
    union all select format('collation %s', o.collname) from pg_catalog.pg_collation o where o.collnamespace in (select oid from n))
  select replace(x, 'icd_expected', 'icd_workbench') from lines
$$;`;

/** The tables of today are made beside those that are there, compared with them, and removed. */
export const COMPARED = String.raw`-- The tables as ICD Workbench makes them, in a schema that is there for a moment, to compare with.
${REFERENCE}
do $$
declare
  x text;
begin
  select coalesce('there is ' || a.x, 'missing is ' || b.x) into x from icd_governed.structure('icd_workbench') a (x) full join icd_governed.structure('icd_expected') b (x) using (x) where a.x is null or b.x is null order by a.x is null, 1 limit 1;
  if x is not null then raise exception 'The tables are not as ICD Workbench makes them: %. Somebody has changed them, and that could lead past the protection, or they are of a newer form than ${TABLES_FORMAT}, which this script is for. Take the change back first. Nothing was changed.', x; end if;
  if (select format from icd_workbench.meta) is distinct from ${TABLES_FORMAT} then raise exception 'This script is for form ${TABLES_FORMAT} of the tables of ICD Workbench, and these have another. Nothing was changed.'; end if;
end $$;
drop schema icd_expected cascade;`;

/** One sum over all that the protection rests on. protect() keeps it. `more`: what a later form looks at beside it. */
export const SHAPE = (verb: Verb, more = '', rights = 'f.proacl') => String.raw`-- All that the protection rests on, as one sum: the tables, triggers, rules, policies and functions, and who may call them.
${verb} function icd_governed.shape() returns text
language sql stable security definer set search_path = pg_catalog, pg_temp set quote_all_identifiers = off as $$
  with spaces as (select oid from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed')),
  parts as (
    select 'trigger ' || t.tgenabled::text || pg_get_triggerdef(t.oid) as x from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid where c.relnamespace in (select oid from spaces) and not t.tgisinternal
    union all select format('rule %s %s', c.relname, r.rulename) from pg_catalog.pg_rewrite r join pg_catalog.pg_class c on c.oid = r.ev_class where c.relnamespace in (select oid from spaces) and c.relkind in ('r', 'p')
    union all select format('policy %s.%s %s %s %s %s %s %s', c.relnamespace::regnamespace, c.relname, l.polname, l.polcmd, l.polpermissive, (select string_agg(coalesce(a.rolname, 'public'), ',' order by a.rolname) from unnest(l.polroles) o left join pg_catalog.pg_roles a on a.oid = o),
      pg_get_expr(l.polqual, l.polrelid), pg_get_expr(l.polwithcheck, l.polrelid)) from pg_catalog.pg_policy l join pg_catalog.pg_class c on c.oid = l.polrelid where c.relnamespace in (select oid from spaces)
    union all select s.x from unnest('{icd_workbench,icd_governed}'::text[]) n cross join lateral icd_governed.structure(n) s (x)
    -- Rights to single columns and to the numbers of new projects.
    union all select format('right %s to %s.%s of %s', a.privilege_type, c.relname, t.attname, a.grantee::regrole) from pg_catalog.pg_attribute t join pg_catalog.pg_class c on c.oid = t.attrelid cross join lateral aclexplode(t.attacl) a where c.relnamespace in (select oid from spaces) and a.privilege_type <> 'SELECT'
    union all select format('right %s to %s of %s', a.privilege_type, c.relname, a.grantee::regrole) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a where c.relnamespace in (select oid from spaces) and c.relkind = 'S' and a.grantee <> c.relowner
${more}    union all select format('function %s %s %s', pg_get_functiondef(f.oid), pg_get_userbyid(f.proowner),
      (select string_agg(case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end || a.is_grantable, ',' order by case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end collate "C") from aclexplode(${rights}) a))
      from pg_catalog.pg_proc f where f.pronamespace in (select oid from spaces) and f.prokind = 'f')
  select icd_governed.sum_of(string_agg(x, chr(10) order by x collate "C")) from parts
$$;`;

/** The start of problems(): what is wrong with the database, whatever the project. */
const SET_UP = String.raw`  with mine as (select c.* from pg_catalog.pg_class c where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace)),
  found as (
    select format('Table %s has no row security.', relname) as x from mine where relkind in ('r', 'p') and not relrowsecurity
    union all select format('View %s shows rows of every project.', relname) from mine where relkind = 'm' or relkind = 'v' and not coalesce('security_invoker=true' = any (reloptions), false)
    union all select format('%s %s does not belong to icd_owner.', case when relkind in ('v', 'm') then 'View' else 'Table' end, relname) from mine where relkind in ('r', 'p', 'v', 'm') and pg_get_userbyid(relowner) <> 'icd_owner'
    union all select format('Schema %s does not belong to icd_owner.', nspname) from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed') and pg_get_userbyid(nspowner) <> 'icd_owner'
    -- With a trigger of their own, somebody could have the functions here do more than they say.
    union all select distinct format('%s can be emptied, or given triggers, by an account other than icd_owner.', relname) from mine cross join lateral aclexplode(relacl) a
      where relkind in ('r', 'p', 'v', 'm') and a.grantee <> relowner and a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
    union all select distinct format('An account other than icd_owner can add tables and functions to schema %s.', n.nspname) from pg_catalog.pg_namespace n cross join lateral aclexplode(n.nspacl) a
      where n.nspname in ('icd_workbench', 'icd_governed') and a.grantee <> n.nspowner and a.privilege_type = 'CREATE'
    union all select 'Someone can sign in as icd_owner.' from pg_catalog.pg_roles where rolname = 'icd_owner' and rolcanlogin
    union all select format('Trigger %s of %s is switched off.', t.tgname, c.relname) from pg_catalog.pg_trigger t join mine c on c.oid = t.tgrelid where not t.tgisinternal and t.tgenabled = 'D'
    union all select 'The protection is not as it was set up. An administrator has to look at it, and set it up again.' from icd_governed.meta where shape <> icd_governed.shape()`;

/** Its end: accounts that are not there any more. */
const GONE = String.raw`    union all select distinct format('The account %s is not the one the right was given to.', r.login) from icd_governed.rights r
      where r.project_id = p and not exists (select from pg_catalog.pg_roles a where a.rolname = r.login and a.oid = r.login_id))`;

/** What is wrong with the setup, in words. approve() and release() refuse while there is anything. */
export const PROBLEMS = String.raw`-- What in the setup would let someone past the rules. Approvals and releases are refused while there is anything.
create function icd_governed.problems(p bigint) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
${SET_UP}
    union all select distinct format('%s has a right here and is above the rules.', r.login) from icd_governed.rights r where r.project_id = p and icd_governed.above(r.login_id)
${GONE}
  select x from found where icd_governed.may(p, 'read')
$$;`;

/** What the server calls its own, with the owner of each. */
const ITS_OWN = [['nspowner', 'pg_namespace', `nspname = 'pg_catalog'`], ...['pro:pg_proc', 'opr:pg_operator', 'typ:pg_type', 'rel:pg_class', 'coll:pg_collation', 'con:pg_conversion', 'opc:pg_opclass', 'opf:pg_opfamily', 'cfg:pg_ts_config', 'dict:pg_ts_dict'].map((x) => {
  const [of, table] = x.split(':');
  return [`${of}owner`, table, `${of}namespace = 'pg_catalog'::regnamespace`];
})].map(([owner, table, where]) => `select ${owner} from pg_catalog.${table} where ${where}`).join('\n        union ');
/** Who may write a whole table that belongs to the protection alone. */
const WRITERS = `from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a
      where (c.relnamespace = 'icd_governed'::regnamespace or c.relnamespace = 'icd_workbench'::regnamespace and c.relname = 'meta') and c.relkind = 'r' and a.grantee <> c.relowner and a.privilege_type <> 'SELECT'`;
const WHOM = `case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end`;
/** From form 3 on: rights that are those by default are none that are written down after a restore, and the same. */
export const RIGHTS_3 = `coalesce(f.proacl, acldefault('f', f.proowner))`;
/** Any right to a table that no user reads. */
const ANY_RIGHT_TO = (table: string) => `    union all select format('right %s to %s of %s', a.privilege_type, x.what, ${WHOM}) from (select relacl as acl, '${table}' as what, relowner from pg_catalog.pg_class where oid = 'icd_governed.${table}'::regclass
      union all select k.attacl, '${table}.' || k.attname, c.relowner from pg_catalog.pg_attribute k join pg_catalog.pg_class c on c.oid = k.attrelid where c.oid = 'icd_governed.${table}'::regclass) x cross join lateral aclexplode(x.acl) a where a.grantee <> x.relowner and a.privilege_type = 'SELECT'
`;
/** What the sum also covers from form 3 on. */
export const SHAPE_ALSO_3 = `    -- Rights to a whole table of the protection.
    union all select format('right %s to %s of %s', a.privilege_type, c.oid::regclass, ${WHOM}) ${WRITERS}
    -- And any right to the one that nobody reads.
${ANY_RIGHT_TO('tally')}`;
export const SHAPE_ALSO_4 = SHAPE_ALSO_3 + ANY_RIGHT_TO('checkers');

/** From form 3 on: what is wrong, for the administrator, and the part of it that problems() shows to a user. */
const FAULTS = (verb: Verb, more = '') => String.raw`-- What in the setup would let someone past the rules, in one project, with what to do about it. For the administrator, who has no right in
-- a project: users ask problems(). Approvals and releases are refused while there is anything. Reading and editing go on.
${verb} function icd_governed.faults(p bigint) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
${SET_UP}
    union all select 'The role icd_owner has rights that it must not have. An administrator of the database takes them away: icd_owner is no superuser, and does not pass row security, make accounts or replicate.'
      from pg_catalog.pg_roles where rolname = 'icd_owner' and (rolsuper or rolbypassrls or rolcreaterole or rolreplication)
    union all select distinct format('%s may write to %s, which is for the protection alone%s. An administrator of the database takes that right away.', case when a.grantee = 0 then 'Everybody' else pg_get_userbyid(a.grantee)::text end, c.oid::regclass, ${GRANTED('c.relowner')}) ${WRITERS}
    union all select format('Trigger %s of %s is switched off in ordinary sessions.', t.tgname, c.relname) from pg_catalog.pg_trigger t join mine c on c.oid = t.tgrelid where not t.tgisinternal and t.tgenabled = 'R'
    union all select 'The triggers do not run in this session, as session_replication_role is replica. An administrator of the database sets it back to origin.' where current_setting('session_replication_role') = 'replica'
    -- The functions here rest on what the server itself calls by these names.
    union all select 'An account other than that of the server can add to the schema pg_catalog. An administrator of the database takes that right away.' where exists (
      select from pg_catalog.pg_namespace n cross join lateral aclexplode(n.nspacl) a where n.nspname = 'pg_catalog' and a.grantee <> n.nspowner and a.privilege_type = 'CREATE')
    union all select distinct format('Something in the schema pg_catalog belongs to %s, who is no superuser. An administrator of the database looks at it, and removes it or takes it over.', r.rolname)
      from (${ITS_OWN}) o (owner)
      join pg_catalog.pg_roles r on r.oid = o.owner where not r.rolsuper
    union all select format('%s has a right here and is above the rules: %s. An administrator of the database takes that away, or gives this person a second account for work in the project.', x.login, x.why)
      from (select r.login, icd_governed.above_by(r.login_id) as why from icd_governed.rights r where r.project_id = p group by r.login, r.login_id) x where x.why is not null
    union all select format('The working copy holds edits that nobody is noted for, made while the protection did not run or before it looked for them. Commits wait as well. An administrator of the database finds out who may have made them, and names those accounts: select icd_governed.settle(%s, array[''...''], ''why'');', p)
      -- It reads the tables as icd_owner. One that belongs to somebody else is named above.
      where case when exists (select from mine where relkind = 'r' and pg_get_userbyid(relowner) <> 'icd_owner') then false else icd_governed.unnoted(p) end
    union all select 'The number of the form of this project was set back, so that older versions could open it. An administrator of the database adds 1000 to it.' from icd_workbench.projects x join icd_governed.projects g on g.project_id = x.id where x.id = p and x.format < 1000
${STRANGERS}
${more}${GONE}
  select x from found
$$;`;
export const PROBLEMS_3 = String.raw`${FAULTS('create')}

create or replace function icd_governed.problems(p bigint) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select x from icd_governed.faults(p) x where icd_governed.may(p, 'read')
$$;`;

/** From form 4 on also what a checker could do beside checking. */
export const FAULTS_4 = FAULTS('create or replace', CHECKER_FAULTS);

/** A step of protect(): it stops at a trigger or a rule of somebody else. */
export const NOTHING_OF_OTHERS = String.raw`  -- A trigger or a rule of somebody else would run with the rights of icd_owner. Whoever made it has to take it away first.
  for t in select c.oid::regclass as name, x.what from pg_catalog.pg_class c join (
      select tgrelid as rel, 'trigger ' || tgname as what from pg_catalog.pg_trigger r join pg_catalog.pg_proc f on f.oid = r.tgfoid where not r.tgisinternal and f.pronamespace <> 'icd_governed'::regnamespace
      union all select ev_class, 'rule ' || rulename from pg_catalog.pg_rewrite w join pg_catalog.pg_class k on k.oid = w.ev_class where k.relkind in ('r', 'p')) x on x.rel = c.oid
    where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    raise exception 'Table % has a % that is not part of ICD Workbench. Remove it first. Nothing was changed.', t.name, t.what;
  end loop;`;
