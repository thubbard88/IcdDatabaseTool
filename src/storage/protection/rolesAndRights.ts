import { LIMITS, said } from '../../core/stored/acts';
import { REFUSED } from './common';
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

/** Whether an account has a right, and who is above the rules. */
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

/** Gives a right in a project, or takes it away. */
export const SET_RIGHT = String.raw`create function icd_governed.set_right(p bigint, who name, wanted text, as_role text, give boolean, reason text) returns json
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
      when who is null or give is null or icd_governed.blank(reason) or wanted is null or wanted not in ('read', 'edit', 'review', 'release', 'manage') or (wanted = 'review') <> (as_role <> '') or length(as_role) > ${LIMITS.name} then 'Say which right, and why.'
      when give and as_role <> '' and not icd_governed.visible(as_role) then 'The name of the approval holds a character that cannot be seen.'
      when not give and not exists (select from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role) then 'The account does not have this right.'
      when give and (a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid)) then 'This account cannot have rights here.'
      when not give and wanted = 'manage' and not exists (select from icd_governed.rights r join pg_catalog.pg_roles x on x.oid = r.login_id and x.rolname = r.login
        where r.project_id = p and r.what = 'manage' and r.login <> who and x.rolcanlogin and coalesce(x.rolvaliduntil > now(), true) and not icd_governed.above(x.oid)) then 'A governed project needs a project manager. Give someone else that right first.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    delete from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role;
    if give then insert into icd_governed.rights values (p, who, a.oid, wanted, as_role); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'right', json_build_object('to', who, 'toId', a.oid::bigint, 'right', wanted, 'role', as_role, 'given', give, 'reason', reason)));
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
export const GRANTS = String.raw`  -- Rights that were given before stay, but for those that lead past the rules: emptying a table, triggers, and more tables.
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
  grant insert, update, delete on all tables in schema icd_workbench to icd_members;
  revoke insert, update, delete on icd_workbench.meta from icd_members;
  -- To everybody, as row security and the workbench ask for it in every project.
  grant usage on schema icd_governed to public;
  grant select on icd_governed.meta to public;
  grant execute on function icd_governed.shut(text), icd_governed.standing(text) to public;
  grant execute on function icd_governed.may(bigint, text, text), icd_governed.counting(bigint), icd_governed.problems(bigint), icd_governed.verify(bigint, bigint, text),
    icd_governed.commit(bigint, integer, json, json), icd_governed.approve(bigint, integer, text, integer, integer, text), icd_governed.revoke_approval(bigint, bigint, text),
    icd_governed.release(bigint, integer, text, integer, text, json, text, text), icd_governed.decide(bigint, text, json, text),
    icd_governed.set_policy(bigint, text[], boolean, text), icd_governed.set_right(bigint, name, text, text, boolean, text) to icd_readers;`;
