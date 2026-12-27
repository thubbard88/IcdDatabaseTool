import { LIMITS, said } from '../../core/stored/acts';
import { GRANTED, REFUSED, type Verb } from './common';
import { POLICY_FROM, POLICY_NEED } from './policy';
import { HELD } from './schemaGuards';

/**
 * Who may do what? The three roles of the database, the rights in a project, who may change those and the rules for approvals, and what
 * each role may do with each table and function.
 */

/** In a `do` block, with `bad text` declared: whoever belongs to icd_owner could have put anything where only the protection should be. */
export const LOOK_AT_MEMBERS = `select string_agg(r.rolname, ', ' order by r.rolname) into bad from pg_catalog.pg_roles r
    where not r.rolsuper and r.rolname not in ('icd_owner', current_user) and to_regrole('icd_owner') is not null and pg_has_role(r.oid, to_regrole('icd_owner')::oid, 'member');
  if bad is not null then raise exception 'These accounts belong to icd_owner, and so could have changed all that the protection rests on: %. If that is another administrator, run this with that account. If not, the role was made or given by somebody who must not, and nothing that belongs to it can be trusted. Nothing was changed.', bad; end if;`;

/** The first thing that runs: whether this can be done here, the roles, and the tables out of the hands of whoever made them. */
export const ROLES = String.raw`-- Before anything is changed: whether this can be done here. Until the tables were looked at further down, nothing in them is read, and
-- nothing that somebody else made is called: whoever made them may have left something that runs with the rights of whoever reads.
do $$
declare
  x record;
  bad text;
begin
  -- With an older view of the data than the locks give, something put in meanwhile would not be seen.
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed". Nothing was changed.'; end if;
  if current_setting('server_version_num')::integer < 160000 then raise exception 'Governed projects need PostgreSQL 16 or newer. Nothing was changed.'; end if;
  if to_regclass('icd_workbench.meta') is null then raise exception 'This database has no tables for ICD Workbench. Nothing was changed.'; end if;
  if to_regclass('icd_workbench.integration_records') is null then raise exception 'The tables of ICD Workbench are of an older form. Bring them up to date first, with "ICD Workbench: Connect to Database". Nothing was changed.'; end if;
  if current_setting('server_encoding') <> 'UTF8' then raise exception 'Governed projects need a database with the encoding UTF8. Nothing was changed.'; end if;
  if to_regnamespace('icd_expected') is not null then raise exception 'There is a schema icd_expected, which this script makes for a moment. Rename or remove that one first. Nothing was changed.'; end if;
  if to_regnamespace('icd_governed') is not null then raise exception 'This database has the protection already. Nothing was changed.'; end if;
  -- icd_owner owns everything, and nobody can sign in as it. Each account that works here is given one of the others: icd_readers for whoever
  -- reads, approves or releases, and icd_members, which can also write, for whoever edits. Whoever is in icd_members can change and remove every
  -- project that is not governed, and can lock the tables.
  if not exists (select from pg_catalog.pg_roles where rolname = 'icd_owner') then create role icd_owner nologin; end if;
  if not exists (select from pg_catalog.pg_roles where rolname = 'icd_members') then create role icd_members nologin; end if;
  if not exists (select from pg_catalog.pg_roles where rolname = 'icd_readers') then create role icd_readers nologin; end if;
  grant icd_readers to icd_members;
  if exists (select from pg_catalog.pg_roles where rolname = 'icd_owner' and (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole)) then raise exception 'The role icd_owner can sign in, or has rights it must not have. Nothing was changed.'; end if;
  ${LOOK_AT_MEMBERS}
  -- An administrator who is not a superuser can hand tables only to a role they belong to.
  if not (select rolsuper from pg_catalog.pg_roles where rolname = current_user) then execute format('grant icd_owner to %I with inherit true, set true', current_user); end if;
  -- The accounts that made the tables lose them below. They go on working as members.
  for x in select distinct r.rolname as name from pg_catalog.pg_class c join pg_catalog.pg_roles r on r.oid = c.relowner
    where c.relnamespace = 'icd_workbench'::regnamespace and not r.rolsuper and r.rolname not in ('icd_owner', current_user) loop
    execute format('grant icd_members to %I', x.name);
  end loop;
  -- From here on nobody changes them, so that what is looked at below is what is protected. The schema first: whoever owns it could call
  -- it something else at any moment, and put one of their own in its place.
  alter schema icd_workbench owner to icd_owner;
  begin
    lock table ${HELD} in access exclusive mode;
  exception when undefined_table or wrong_object_type then raise exception 'The tables are not as ICD Workbench makes them: %. Nothing was changed.', sqlerrm;
  end;
end $$;`;

/** The rights in a project. */
export const RIGHTS_TABLE = String.raw`-- A right counts only while the name and the number of the login both fit. After a restore on another server they do not.
create table icd_governed.rights (
  project_id bigint not null references icd_governed.projects,
  login name not null,
  login_id oid not null,
  what text not null check (what in ('read', 'edit', 'review', 'release', 'manage')),
  role text not null default '' check ((what = 'review') = (role <> '')),
  primary key (project_id, login, what, role)
);`;

/** Whether an account has a right, and who is above the rules, as in forms 1 and 2. */
export const MAY = String.raw`-- Who may do what ------------------------------------------------------------------------------

create function icd_governed.holds(p bigint, who name, who_id oid, wanted text, as_role text default null) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from icd_governed.rights r join pg_catalog.pg_roles a on a.oid = r.login_id and a.rolname = r.login
    where r.project_id = p and r.login = who and r.login_id = who_id
      and (wanted = 'read' or r.what = wanted and (wanted <> 'review' or r.role = as_role)))
$$;

-- session_user is the login. "set role" does not change it. system_user is null when the server asked for no proof of it.
create function icd_governed.may(p bigint, wanted text, as_role text default null) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select system_user is not null and icd_governed.holds(p, session_user, (select oid from pg_catalog.pg_roles where rolname = session_user), wanted, as_role)
$$;

-- The governed projects in which this login does not have a right. 'none' gives all of them.
create function icd_governed.shut(wanted text) returns bigint[]
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(array_agg(project_id), '{}') from icd_governed.projects where wanted = 'none' or icd_governed.may(project_id, wanted) is not true
$$;

-- Accounts that can get past the rules, or take on another account. They use a second account for work in a project.
create function icd_governed.above(who oid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select from pg_catalog.pg_roles a where a.oid = who and (a.rolsuper or a.rolbypassrls or a.rolcreaterole or a.rolreplication
    or exists (select from pg_catalog.pg_roles g where g.rolname in ('icd_owner', 'pg_execute_server_program', 'pg_write_server_files', 'pg_read_server_files') and pg_has_role(a.oid, g.oid, 'member'))
    or exists (select from pg_catalog.pg_database d where d.datname = current_database() and pg_has_role(a.oid, d.datdba, 'member'))))
$$;`;

/** Roles of the server that lead past the rules, and what each lets an account do. */
const LEADS_PAST: Record<string, string> = {
  icd_owner: 'owns all that is protected',
  pg_execute_server_program: 'can run programs on the server',
  pg_write_server_files: 'can write files on the server',
  pg_read_server_files: 'can read files on the server',
  pg_create_subscription: 'can have the server write what another server sends',
  pg_maintain: 'can lock and rebuild every table',
  pg_write_all_data: 'can write to every table',
  pg_read_all_data: 'can read every table, also where the server keeps passwords',
};
/**
 * Settings that switch off the triggers, open the tables of the server, or say what code it loads or runs, on PostgreSQL 16 to 18, also as Debian builds it
 * (extension_destdir). Others that
 * an administrator allows somebody to set do not matter here: test/governed/roles.test.ts goes through all that a server has.
 */
export const SETTINGS = ['session_replication_role', 'allow_system_table_mods', 'session_preload_libraries', 'dynamic_library_path', 'extension_control_path', 'extension_destdir', 'output_plugin_libraries',
  'plperl.on_plperl_init', 'plperl.on_plperlu_init', 'pltcl.start_proc', 'pltclu.start_proc'];
/** Where the server keeps passwords, and values out of every table for its planner. */
const KEPT_BY_SERVER = ['pg_authid', 'pg_shadow', 'pg_statistic', 'pg_statistic_ext_data'];
/** Functions that reach the files of the server, for those whom an administrator gives them. */
const REACH_FILES = ['lo_export', 'lo_import', 'pg_read_binary_file', 'pg_read_file'];
/** The superuser that made the server, for whom each superuser gives and takes rights to settings and roles. */
const FIRST = '10';
const quoted = (all: string[]) => all.map((x) => `'${x}'`).join(', ');

/** From form 3 on: who is above the rules, and by what. */
export const ABOVE_3 = String.raw`-- How an account comes by a role: the role that it was given itself, and then each step, with who granted it. The shortest way. Null when
-- it belongs to it in another way, as the owner of a database does.
create function icd_governed.way(who oid, target oid) returns text[]
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  seen oid[] := array[who];
  ways jsonb := jsonb_build_object(who, '[]'::jsonb);
  level oid[] := array[who];
  following oid[];
  m record;
begin
  while cardinality(level) > 0 loop
    following := '{}';
    for m in select distinct on (r.rolname) x.roleid, x.member, r.rolname as name, pg_get_userbyid(x.member) as whose, pg_get_userbyid(x.grantor) as giver
      from pg_catalog.pg_auth_members x join pg_catalog.pg_roles r on r.oid = x.roleid where x.member = any (level) and x.roleid <> all (seen) order by r.rolname, 4, 5 loop
      ways := ways || jsonb_build_object(m.roleid, case when m.member = who then jsonb_build_array(m.name) else ways -> m.member::text end || to_jsonb(format('%s in %s, granted by %s', m.whose, m.name, m.giver)));
      if m.roleid = target then return array(select jsonb_array_elements_text(ways -> target::text)); end if;
      seen := seen || m.roleid;
      following := following || m.roleid;
    end loop;
    level := following;
  end loop;
  return null;
end $$;

-- By what an account is above the rules, in words that follow its name, or null. An account has what it holds itself, and what each role
-- holds that it belongs to: directly or by way of others, and whether it inherits from that role, may take it on, or may only give it.
create function icd_governed.above_by(who oid) returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with taken as (select g.* from pg_catalog.pg_roles a join pg_catalog.pg_roles g on pg_has_role(a.oid, g.oid, 'member') where a.oid = who),
  found (role, place, what) as (
    select t.oid, 1, case when t.rolsuper then 'is a superuser' when t.rolbypassrls then 'is not held by row security' when t.rolcreaterole then 'can make and change accounts' else 'can copy the whole server' end
      from taken t where t.rolsuper or t.rolbypassrls or t.rolcreaterole or t.rolreplication
    union all select t.oid, 2, n.what from taken t join (values ${Object.entries(LEADS_PAST).map(([k, v]) => `('${k}', '${v}')`).join(', ')}) n (name, what) on n.name = t.rolname
    union all select t.oid, 3, 'owns this database' from taken t join pg_catalog.pg_database d on d.datdba = t.oid where d.datname = current_database()
    -- A setting can be given to everybody too.
    union all select t.oid, 4, format('may set %s%s%s%s', p.parname, case when a.privilege_type = 'SET' then '' else ' for the whole server' end, case when a.grantee = 0 then ', as everybody may' else '' end, ${GRANTED(FIRST)})
      from taken t cross join pg_catalog.pg_parameter_acl p cross join lateral aclexplode(p.paracl) a where a.grantee in (t.oid, 0) and (a.privilege_type <> 'SET' or p.parname in (${quoted(SETTINGS)}))
    union all select who, 5, format('works with session_replication_role = replica, which switches the triggers off, set for %s%s', case when s.setrole = 0 then 'every account' else 'this account' end, case when s.setdatabase = 0 then '' else ' in this database' end) from pg_catalog.pg_db_role_setting s cross join lateral unnest(s.setconfig) c
      where s.setrole in (who, 0) and (s.setdatabase = 0 or s.setdatabase = (select d.oid from pg_catalog.pg_database d where d.datname = current_database())) and lower(c) = 'session_replication_role=replica'
    -- As they were given, so that the role is named that holds the right, and not one that inherits it.
    union all select t.oid, 6, format('may write to %s%s%s', c.oid::regclass, case when a.grantee = 0 then ', as everybody may' else '' end, ${GRANTED('c.relowner')}) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a join taken t on a.grantee in (t.oid, 0)
      where c.relnamespace = 'icd_governed'::regnamespace and c.relkind = 'r' and a.privilege_type <> 'SELECT'
    union all select t.oid, 7, format('may read %s, where the server keeps passwords or values of every table%s%s', c.relname, case when a.grantee = 0 then ', as everybody may' else '' end, ${GRANTED('c.relowner')})
      from (select relname, relacl as acl, relnamespace, relowner from pg_catalog.pg_class union all select k.relname, b.attacl, k.relnamespace, k.relowner from pg_catalog.pg_attribute b join pg_catalog.pg_class k on k.oid = b.attrelid) c cross join lateral aclexplode(c.acl) a join taken t on a.grantee in (t.oid, 0)
      where c.relnamespace = 'pg_catalog'::regnamespace and c.relname in (${quoted(KEPT_BY_SERVER)}) and a.privilege_type = 'SELECT'
    union all select t.oid, 8, format('may call %s, which reaches files on the server%s%s', f.oid::regprocedure, case when a.grantee = 0 then ', as everybody may' else '' end, ${GRANTED('f.proowner')})
      from pg_catalog.pg_proc f cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a join taken t on a.grantee in (t.oid, 0)
      where f.pronamespace = 'pg_catalog'::regnamespace and f.proname in (${quoted(REACH_FILES)}))
  -- What a role holds, everybody in it has, and everybody in each role on the way there.
  select case when x.role = who then 'it ' || x.what else format('it can take on the role %s%s, which %s', x.rolname, ' (' || array_to_string(w.steps[2:], '; ') || ')', x.what)
      || case when cardinality(w.steps) > 2 then format('; so can everybody else in the role %s', w.steps[1]) else '' end end
    from (select f.role, f.what, r.rolname from found f join pg_catalog.pg_roles r on r.oid = f.role order by f.place, f.role <> who, r.rolname, f.what limit 1) x
      cross join lateral (select icd_governed.way(who, x.role)) w (steps)
$$;

create or replace function icd_governed.above(who oid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select icd_governed.above_by(who) is not null
$$;`;

/** From form 3 on: which numbers of projects are closed to whoever asks. The policies ask it, so everybody who can connect to the database may, also without a role. */
export const SHUT_3 = String.raw`-- The numbers of projects that are closed to this login, up to the highest of a governed one: all but those of projects that are not
-- governed, and of governed ones in which the login has the right. 'none' closes every governed project. A number of a project that was
-- removed, or never came to be, is among them as well, so that nobody learns from it which governed projects there are.
-- Everybody who can connect to the database may ask, also an account without any role, and learns how high these numbers go.
create function icd_governed.shut(wanted text) returns int8multirange
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce((select int8multirange(int8range(null, max(g.project_id), '[]')) - coalesce((select range_agg(int8range(w.id, w.id, '[]')) from icd_workbench.projects w
      where w.id <= (select max(project_id) from icd_governed.projects) and (not exists (select from icd_governed.projects x where x.project_id = w.id) or wanted <> 'none' and icd_governed.may(w.id, wanted))), '{}')
    from icd_governed.projects g having count(*) > 0), '{}')
$$;`;

/** Changes the rules for approvals. */
export const SET_POLICY = String.raw`create function icd_governed.set_policy(p bigint, roles text[], allow_self boolean, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  why text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'manage') then return icd_governed.refused_act(p, 'policy', 'This account may not change the rules.'); end if;
  begin
    s := icd_governed.enter(p);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'manage') then 'This account may not change the rules.'
      when length(reason) > ${LIMITS.reason} then 'A reason can have ${said(LIMITS.reason)} characters.'
      when not icd_governed.are_roles(roles) or allow_self is null or icd_governed.blank(reason) then 'Name at least one approval and at most ${LIMITS.roles}, each by another name of at most ${said(LIMITS.name)} characters and without characters that cannot be seen, and give a reason.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    update icd_governed.projects set policy_no = policy_no + 1, required = roles, self_approval = allow_self where project_id = p;
    perform icd_governed.put_part(p, 'approvals', to_json(roles));
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'policy', json_build_object('policy', s.policy_no + 1, 'required', roles, 'selfApproval', allow_self,
      'before', json_build_object('required', s.required, 'selfApproval', s.self_approval), 'reason', reason)));
  exception when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'policy', sqlerrm);
  end;
end $$;`;

/** From form 4 on the rules hold the release policy too. */
export const SET_POLICY_4 = String.raw`-- What a governed project does not take in a release policy that can be read, or null.
create function icd_governed.policy_refused(v json) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when v -> 'rules' ->> 'approvals' <> 'block' then 'A governed project is not released without its approvals. "approvals" in its release policy can only be "block".' end
$$;

-- Writes the record where the workbench reads it, with the name of what is in the project now. Null takes it away.
create function icd_governed.hold_policy(p bigint, v json) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if v is null then
    delete from icd_workbench.project_parts where project_id = p and name = 'releasePolicy';
    return;
  end if;
  perform icd_governed.put_part(p, 'releasePolicy', v);
  if not exists (select from icd_workbench.project_parts where project_id = p and name = 'needs' and json_typeof(value) = 'array' and value::jsonb ? '${POLICY_NEED}') then
    -- Only names that are known here are carried on.
    perform icd_governed.put_part(p, 'needs', (select json_agg(x order by n) from (select x, n from icd_workbench.project_parts c cross join lateral json_array_elements_text(case when json_typeof(c.value) = 'array' then c.value else '[]' end) with ordinality y (x, n) where c.project_id = p and c.name = 'needs' and icd_governed.has_need(p, x) is not null
      union all select '${POLICY_NEED}', 1000000) y));
  end if;
  update icd_workbench.projects set format = format - format % 1000 + ${POLICY_FROM} where id = p and format % 1000 < ${POLICY_FROM};
end $$;

-- "policy" is the new release policy. JSON null takes it away. Without it, the one that is there stays. The number in it is given here.
-- "seen_policy" is the number of the rules that the caller looked at. It has to be there, so that nobody sets aside what somebody else set meanwhile.
create function icd_governed.set_policy(p bigint, roles text[], allow_self boolean, reason text, policy json default null, seen_policy integer default null) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  why text;
  rules json;
  rules_sum text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'manage') then return icd_governed.refused_act(p, 'policy', 'This account may not change the rules.'); end if;
  begin
    -- The row of the project can get another form below. So it is locked for that at once, before the row that every act locks.
    if json_typeof(policy) = 'object' then perform from icd_workbench.projects where id = p for no key update; end if;
    s := icd_governed.enter(p);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'manage') then 'This account may not change the rules.'
      when length(reason) > ${LIMITS.reason} then 'A reason can have ${said(LIMITS.reason)} characters.'
      when not icd_governed.are_roles(roles) or allow_self is null or icd_governed.blank(reason) then 'Name at least one approval and at most ${LIMITS.roles}, each by another name of at most ${said(LIMITS.name)} characters and without characters that cannot be seen, and give a reason.'
      when seen_policy is null then 'Say which rules were looked at, by their number, in "seen_policy".'
      when seen_policy <> s.policy_no then 'The rules were changed by somebody else meanwhile. Look at them, and change them again.'
    end;
    if why is null and json_typeof(policy) <> 'null' then why := coalesce(icd_governed.policy_error(policy), icd_governed.policy_refused(policy)); end if;
    if why is not null then perform icd_governed.refuse(why); end if;
    rules := case when policy is null then s.release_policy when json_typeof(policy) <> 'null' then policy end;
    if rules is not null then
      rules := icd_governed.policy_record(rules, s.policy_no + 1);
      rules_sum := icd_governed.checksum(icd_governed.effective_policy(rules, roles, allow_self));
    end if;
    update icd_governed.projects set policy_no = policy_no + 1, required = roles, self_approval = allow_self, release_policy = rules, policy_sum = rules_sum where project_id = p;
    perform icd_governed.put_part(p, 'approvals', to_json(roles));
    if rules is not null or s.release_policy is not null then perform icd_governed.hold_policy(p, rules); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'policy', icd_governed.joined(json_build_object('policy', s.policy_no + 1, 'required', roles, 'selfApproval', allow_self,
      'before', icd_governed.joined(json_build_object('required', s.required, 'selfApproval', s.self_approval), case when s.release_policy is not null then json_build_object('releasePolicy', s.release_policy) end), 'reason', reason),
      case when rules is not null then json_build_object('releasePolicy', rules, 'policySum', rules_sum) end)));
  exception when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'policy', sqlerrm);
  end;
end $$;`;

/** From form 4 on there is the right to check. It is for accounts that do nothing else. */
export const RIGHT_TO_CHECK = `alter table icd_governed.rights drop constraint rights_what_check, add constraint rights_what_check check (what in ('read', 'edit', 'review', 'release', 'manage', 'check'));`;
export const SET_RIGHT_4 = {
  rights: `, 'check'`,
  says: `      when give and wanted = 'check' and not icd_governed.is_checker(who, a.oid) then 'Only an account that the administrator of the database named as a checker can have this right.'
      when give and wanted = 'check' and icd_governed.does_more(who, a.oid) is not null then 'This account cannot check, as a checker can do nothing else: ' || icd_governed.does_more(who, a.oid) || '.'
      when give and wanted <> 'check' and exists (select from icd_governed.checkers c where c.login = who) then 'This account is a checker, and a checker can have no other right.'\n`,
  // Who named the account is not in the events of a project that was governed after that.
  event: ['icd_governed.joined(', `, case when give and wanted = 'check' then (select json_build_object('named', json_build_object('by', c.named_by, 'at', to_char(c.named_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'reason', c.reason)) from icd_governed.checkers c where c.login = who) end)`],
};
/** Gives a right in a project, or takes it away. */
export const SET_RIGHT = (verb: Verb, by = { rights: '', says: '', event: ['', ''] }) => String.raw`${verb} function icd_governed.set_right(p bigint, who name, wanted text, as_role text, give boolean, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  a pg_catalog.pg_roles;
  why text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'manage') then return icd_governed.refused_act(p, 'right', 'This account may not give or take rights.'); end if;
  begin
    s := icd_governed.enter(p);
    as_role := coalesce(as_role, '');
    select * into a from pg_catalog.pg_roles r where r.rolname = who;
    why := case
      when s.project_id is null or not icd_governed.may(p, 'manage') then 'This account may not give or take rights.'
      when length(reason) > ${LIMITS.reason} then 'A reason can have ${said(LIMITS.reason)} characters.'
      when who is null or give is null or icd_governed.blank(reason) or wanted is null or wanted not in ('read', 'edit', 'review', 'release', 'manage'${by.rights}) or (wanted = 'review') <> (as_role <> '') or length(as_role) > ${LIMITS.name} then 'Say which right, and why.'
      when give and as_role <> '' and not icd_governed.visible(as_role) then 'The name of the approval holds a character that cannot be seen.'
      when not give and not exists (select from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role) then 'The account does not have this right.'
      when give and (a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid)) then 'This account cannot have rights here.'
${by.says}      when not give and wanted = 'manage' and not exists (select from icd_governed.rights r join pg_catalog.pg_roles x on x.oid = r.login_id and x.rolname = r.login
        where r.project_id = p and r.what = 'manage' and r.login <> who and x.rolcanlogin and coalesce(x.rolvaliduntil > now(), true) and not icd_governed.above(x.oid)) then 'A governed project needs a project manager. Give someone else that right first.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    delete from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role;
    if give then insert into icd_governed.rights values (p, who, a.oid, wanted, as_role); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'right', ${by.event[0]}json_build_object('to', who, 'toId', a.oid::bigint, 'right', wanted, 'role', as_role, 'given', give, 'reason', reason)${by.event[1]}));
  exception when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'right', sqlerrm);
  end;
end $$;`;

/** A step of protect(): everything belongs to icd_owner. */
export const OWNERS = String.raw`  -- Owners. The schemas first, as an owner of a table needs the right to add to its schema.
  for t in select nspname as name from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed') and pg_get_userbyid(nspowner) <> 'icd_owner' loop
    execute format('alter schema %I owner to icd_owner', t.name);
  end loop;
  for t in select c.oid::regclass as name, c.relkind from pg_catalog.pg_class c where c.relkind in ('r', 'v') and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and pg_get_userbyid(c.relowner) <> 'icd_owner' loop
    execute format('alter %s %s owner to icd_owner', case t.relkind when 'v' then 'view' else 'table' end, t.name);
  end loop;
  for t in select f.oid::regprocedure as name from pg_catalog.pg_proc f where f.pronamespace = 'icd_governed'::regnamespace and pg_get_userbyid(f.proowner) <> 'icd_owner' loop
    execute format('alter function %s owner to icd_owner', t.name);
  end loop;`;

/** A step of protect(): takes away what leads past the rules, and gives each role what it needs. */
/** From form 3 on: a table that no user reads, whoever was given a right to all of them. */
const READ_BY_NOBODY = (table: string) => `  for t in select distinct case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a where c.oid = 'icd_governed.${table}'::regclass and a.grantee <> c.relowner loop
    execute format('revoke all on icd_governed.${table} from %s cascade', t.whom);
  end loop;\n`;
export const GRANTS_3 = READ_BY_NOBODY('tally');
export const GRANTS_4 = GRANTS_3 + READ_BY_NOBODY('checkers');
/** What the functions take that a later form makes with more, and which it adds. */
const CALLS_1 = { release: '', policy: '', more: '' };
export const CALLS_4 = { release: ', json', policy: ', json, integer', more: ',\n    icd_governed.to_check(), icd_governed.record_check(bigint, integer, text, integer, integer, json, json), icd_governed.fitting_evidence(bigint)' };
export const GRANTS = (more = '', calls = CALLS_1) => String.raw`  -- Rights that were given before stay, but for those that lead past the rules: emptying a table, triggers, and more tables.
  for t in select c.oid::regclass as name, a.privilege_type as what, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a
    where c.relkind in ('r', 'v') and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and a.grantee <> c.relowner
      and (a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE') or a.privilege_type <> 'SELECT' and (c.relname = 'meta' or c.relnamespace = 'icd_governed'::regnamespace)) loop
    execute format('revoke %s on %s from %s cascade', t.what, t.name, t.whom);
  end loop;
  for t in select c.oid::regclass as name, k.attname as col, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom, a.privilege_type as what
    from pg_catalog.pg_attribute k join pg_catalog.pg_class c on c.oid = k.attrelid cross join lateral aclexplode(k.attacl) a where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and a.privilege_type <> 'SELECT' loop
    execute format('revoke %s (%I) on %s from %s cascade', t.what, t.col, t.name, t.whom);
  end loop;
  for t in select c.oid::regclass as name, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a where c.relkind = 'S' and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and a.grantee <> c.relowner loop
    execute format('revoke all on sequence %s from %s cascade', t.name, t.whom);
  end loop;
  for t in select n.nspname as name, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom from pg_catalog.pg_namespace n cross join lateral aclexplode(n.nspacl) a
    where n.nspname in ('icd_workbench', 'icd_governed') and a.grantee <> n.nspowner and a.privilege_type = 'CREATE' loop
    execute format('revoke create on schema %I from %s cascade', t.name, t.whom);
  end loop;
  for t in select distinct f.oid::regprocedure as name, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_catalog.pg_proc f cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a where f.pronamespace = 'icd_governed'::regnamespace and a.grantee <> f.proowner loop
    execute format('revoke all on function %s from %s cascade', t.name, t.whom);
  end loop;

  grant usage on schema icd_workbench, icd_governed to icd_readers;
  grant select on all tables in schema icd_workbench, icd_governed to icd_readers;
${more}  grant insert, update, delete on all tables in schema icd_workbench to icd_members;
  revoke insert, update, delete on icd_workbench.meta from icd_members;
  -- To everybody, as row security and the workbench ask for it in every project.
  grant usage on schema icd_governed to public;
  grant select on icd_governed.meta to public;
  grant execute on function icd_governed.shut(text), icd_governed.standing(text) to public;
  grant execute on function icd_governed.may(bigint, text, text), icd_governed.counting(bigint), icd_governed.problems(bigint), icd_governed.verify(bigint, bigint, text),
    icd_governed.commit(bigint, integer, json, json), icd_governed.approve(bigint, integer, text, integer, integer, text), icd_governed.revoke_approval(bigint, bigint, text),
    icd_governed.release(bigint, integer, text, integer, text, json, text, text${calls.release}), icd_governed.decide(bigint, text, json, text),
    icd_governed.set_policy(bigint, text[], boolean, text${calls.policy}), icd_governed.set_right(bigint, name, text, text, boolean, text)${calls.more} to icd_readers;`;
