import { SCHEMA, STEPS, TABLES, TABLES_FORMAT } from '../postgresTables';
import { GOVERNED } from './common';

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

/** One sum over all that the protection rests on. protect() keeps it. */
export const SHAPE = String.raw`-- All that the protection rests on, as one sum: the tables, triggers, rules, policies and functions, and who may call them.
create function icd_governed.shape() returns text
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
    union all select format('function %s %s %s', pg_get_functiondef(f.oid), pg_get_userbyid(f.proowner),
      (select string_agg(case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end || a.is_grantable, ',' order by case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end collate "C") from aclexplode(f.proacl) a))
      from pg_catalog.pg_proc f where f.pronamespace in (select oid from spaces) and f.prokind = 'f')
  select icd_governed.sum_of(string_agg(x, chr(10) order by x collate "C")) from parts
$$;`;

/** What is wrong with the setup, in words. approve() and release() refuse while there is anything. */
export const PROBLEMS = String.raw`-- What in the setup would let someone past the rules. Approvals and releases are refused while there is anything.
create function icd_governed.problems(p bigint) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with mine as (select c.* from pg_catalog.pg_class c where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace)),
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
    union all select 'The protection is not as it was set up. An administrator has to look at it, and set it up again.' from icd_governed.meta where shape <> icd_governed.shape()
    union all select distinct format('%s has a right here and is above the rules.', r.login) from icd_governed.rights r where r.project_id = p and icd_governed.above(r.login_id)
    union all select distinct format('The account %s is not the one the right was given to.', r.login) from icd_governed.rights r
      where r.project_id = p and not exists (select from pg_catalog.pg_roles a where a.rolname = r.login and a.oid = r.login_id))
  select x from found where icd_governed.may(p, 'read')
$$;`;

/** A step of protect(): it stops at a trigger or a rule of somebody else. */
export const NOTHING_OF_OTHERS = String.raw`  -- A trigger or a rule of somebody else would run with the rights of icd_owner. Whoever made it has to take it away first.
  for t in select c.oid::regclass as name, x.what from pg_catalog.pg_class c join (
      select tgrelid as rel, 'trigger ' || tgname as what from pg_catalog.pg_trigger r join pg_catalog.pg_proc f on f.oid = r.tgfoid where not r.tgisinternal and f.pronamespace <> 'icd_governed'::regnamespace
      union all select ev_class, 'rule ' || rulename from pg_catalog.pg_rewrite w join pg_catalog.pg_class k on k.oid = w.ev_class where k.relkind in ('r', 'p')) x on x.rel = c.oid
    where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    raise exception 'Table % has a % that is not part of ICD Workbench. Remove it first. Nothing was changed.', t.name, t.what;
  end loop;`;
