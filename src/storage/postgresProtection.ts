/**
 * The protection of governed projects (docs/design/governed-projects.md), as
 * SQL that an administrator reads and then runs once on a database. It changes
 * no record of a project, and governs none: that is `icd_governed.govern`.
 *
 * Nothing in the extension runs it, or offers it, so far. Needs PostgreSQL 16.
 * It protects against changes by users. The administrator of the database can
 * switch it off.
 */

/** The database schema it is in. */
export const GOVERNED = 'icd_governed';

/** Form 1. As with the tables (postgresTables.ts), a form that a database holds already is never edited: the next one is one more entry below. */
const FORM_1 = String.raw`-- Before anything is changed: whether this can be done here.
do $$
declare
  x record;
begin
  if current_setting('server_version_num')::integer < 160000 then raise exception 'Governed projects need PostgreSQL 16 or newer. Nothing was changed.'; end if;
  if to_regclass('icd_workbench.meta') is null then raise exception 'This database has no tables for ICD Workbench. Nothing was changed.'; end if;
  if to_regclass('icd_workbench.integration_records') is null then raise exception 'The tables of ICD Workbench are of an older form. Bring them up to date first, with "ICD Workbench: Connect to Database". Nothing was changed.'; end if;
  if to_regnamespace('icd_governed') is not null then raise exception 'This database has the protection already. Nothing was changed.'; end if;
  -- icd_owner owns everything, and nobody can sign in as it. icd_members is given to each account that works here.
  if not exists (select from pg_roles where rolname = 'icd_owner') then create role icd_owner nologin; end if;
  if not exists (select from pg_roles where rolname = 'icd_members') then create role icd_members nologin; end if;
  if exists (select from pg_roles where rolname = 'icd_owner' and (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole)) then raise exception 'The role icd_owner can sign in, or has rights it must not have. Nothing was changed.'; end if;
  -- An administrator who is not a superuser can hand tables only to a role they belong to.
  if not (select rolsuper from pg_roles where rolname = current_user) then execute format('grant icd_owner to %I with inherit true, set true', current_user); end if;
  -- The accounts that made the tables lose them below. They go on working as members.
  for x in select distinct r.rolname as name from pg_class c join pg_roles r on r.oid = c.relowner
    where c.relnamespace = 'icd_workbench'::regnamespace and not r.rolsuper and r.rolname not in ('icd_owner', current_user) loop
    execute format('grant icd_members to %I', x.name);
  end loop;
end $$;

-- A schema of its own: "grant ... on all tables in schema icd_workbench" must not reach it.
create schema icd_governed;

-- One row: the form of this protection, numbered by itself, and what protect() left, to see whether that was changed since.
create table icd_governed.meta (
  only_row boolean primary key default true check (only_row),
  format integer not null,
  shape text not null default ''
);
insert into icd_governed.meta (format) values (1);

-- One row for each governed project: how it stands now. The events say how it came to that.
create table icd_governed.projects (
  project_id bigint primary key references icd_workbench.projects (id) on delete restrict,
  events bigint not null default 0,
  last_sum text not null default '',
  commit_no integer not null default 1,
  revision text not null,
  checksum text not null,
  policy_no integer not null default 1,
  required text[] not null check (cardinality(required) > 0 and array_position(required, null) is null and array_position(required, '') is null),
  self_approval boolean not null,
  decisions_no integer not null default 1
);

-- A right counts only while the name and the number of the login both fit. After a restore on another server they do not.
create table icd_governed.rights (
  project_id bigint not null references icd_governed.projects,
  login name not null,
  login_id oid not null,
  what text not null check (what in ('read', 'edit', 'review', 'release', 'manage')),
  role text not null default '' check ((what = 'review') = (role <> '')),
  primary key (project_id, login, what, role)
);

-- Commits, approvals, revocations, releases, policies, rights and refusals. "data" is the record. Rows are only ever added.
create table icd_governed.events (
  project_id bigint not null references icd_governed.projects,
  number bigint not null,
  data json not null,
  previous text not null,
  sum text not null,
  action text not null generated always as (data ->> 'action') stored,
  at text not null generated always as (data ->> 'at') stored,
  login text not null generated always as (data ->> 'login') stored,
  primary key (project_id, number)
);
create unique index on icd_governed.events (project_id, lower(data ->> 'label')) where data ->> 'action' = 'release';

-- Who wrote to the working copy since the last commit.
create table icd_governed.contributors (
  project_id bigint not null references icd_governed.projects,
  login_id oid not null,
  primary key (project_id, login_id)
);

-- Who may do what ------------------------------------------------------------------------------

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
  select exists (select from pg_roles a where a.oid = who and (a.rolsuper or a.rolbypassrls or a.rolcreaterole or a.rolreplication
    or exists (select from pg_roles g where g.rolname in ('icd_owner', 'pg_execute_server_program', 'pg_write_server_files', 'pg_read_server_files') and pg_has_role(a.oid, g.oid, 'member'))
    or exists (select from pg_database d where d.datname = current_database() and pg_has_role(a.oid, d.datdba, 'member'))))
$$;

-- Sums ------------------------------------------------------------------------------------------

create function icd_governed.sum_of(t text) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select encode(sha256(convert_to(t, 'UTF8')), 'hex')
$$;

-- The same text as canonical() in src/webview/lib/sha256.ts.
create function icd_governed.canonical(v json) returns text language plpgsql immutable as $$
begin
  case pg_catalog.json_typeof(v)
    when 'object' then return '{' || coalesce((select pg_catalog.string_agg(pg_catalog.to_json(key)::text || ':' || icd_governed.canonical(value), ',' order by key collate pg_catalog."C") from pg_catalog.json_each(v)), '') || '}';
    when 'array' then return '[' || coalesce((select pg_catalog.string_agg(icd_governed.canonical(value), ',' order by place) from pg_catalog.json_array_elements(v) with ordinality x (value, place)), '') || ']';
    when 'string' then return pg_catalog.to_json(v #>> '{}')::text;
    else return v::text;
  end case;
end $$;

create function icd_governed.checksum(v json) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select icd_governed.sum_of(icd_governed.canonical(v))
$$;

-- Whether a record is one that the workbench can read. A record stays for good, so one it cannot read would shut everybody out.
create function icd_governed.texts(v json, required text[], optional text[] default '{}') returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select json_typeof(v) is not distinct from 'object' and not exists (select from unnest(required) k where json_typeof(v -> k) is distinct from 'string')
    and not exists (select from unnest(optional) k where coalesce(json_typeof(v -> k), 'string') <> 'string')
$$;

create function icd_governed.is_decision(v json) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select icd_governed.texts(v, '{finding,item,text,evidence,reason,reviewer,date}') and v ->> 'finding' <> ''
$$;

create function icd_governed.is_commit(v json) returns boolean language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  if not icd_governed.texts(v, '{id,rev,message,design}', '{author,date,request}') or v ->> 'id' = '' or v ->> 'rev' = '' or coalesce(json_typeof(v -> 'format'), 'number') <> 'number'
    or exists (select from unnest('{parents,items,changes}'::text[]) k where coalesce(json_typeof(v -> k), 'array') <> 'array') then return false; end if;
  return not exists (select from json_array_elements(coalesce(v -> 'parents', '[]')) x where json_typeof(x) <> 'string' or x #>> '{}' = '')
    and not exists (select from json_array_elements(coalesce(v -> 'items', '[]')) x where json_typeof(x) <> 'string')
    and not exists (select from json_array_elements(coalesce(v -> 'changes', '[]')) x where json_typeof(x -> 'path') is distinct from 'array' or coalesce(json_typeof(x -> 'prev'), 'string') <> 'string')
    and not exists (select from json_array_elements(coalesce(v -> 'changes', '[]')) x, json_array_elements(x -> 'path') y where json_typeof(y) <> 'string');
end $$;

create function icd_governed.is_design(v json) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select json_typeof(v) is not distinct from 'object' and not exists (
    select from unnest('{signals,subsystems,definitions,interfaces,messages,devices,buses,realizations,subscriptions,mappings,discreteLinks,connectors,connectorTypes}'::text[]) k where json_typeof(v -> k) is distinct from 'array')
$$;

create function icd_governed.is_validation(v json) returns boolean language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  if json_typeof(v) is distinct from 'object' or json_typeof(v -> 'errors') is distinct from 'number' or json_typeof(v -> 'warnings') is distinct from 'number'
    or exists (select from unnest('{unassessed,accepted,reopened}'::text[]) k where coalesce(json_typeof(v -> k), 'number') <> 'number')
    or coalesce(json_typeof(v -> 'decisions'), 'array') <> 'array' then return false; end if;
  return not exists (select from json_array_elements(coalesce(v -> 'decisions', '[]')) x where not icd_governed.is_decision(x));
end $$;

-- What the functions below share. Nobody but they may use these ---------------------------------

-- Locks the project. Every action changes this row, so one that began before another ended is turned away and starts over.
create function icd_governed.enter(p bigint) returns icd_governed.projects language sql set search_path = pg_catalog, pg_temp as $$
  update icd_governed.projects set events = events + 1 where project_id = p returning *
$$;

create function icd_governed.record(p bigint, what text, more json) returns bigint language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  body json;
  next_sum text;
begin
  select * into strict s from icd_governed.projects where project_id = p;
  select row_to_json(x) into body from (select p as project, s.events as number, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
    session_user as login, (select oid::bigint from pg_roles where rolname = session_user) as "loginId", system_user as "signedIn", what as action) x;
  body := (rtrim(body::text, '}') || ',' || ltrim(more::text, '{'))::json;
  next_sum := icd_governed.sum_of(s.last_sum || body::text);
  insert into icd_governed.events (project_id, number, data, previous, sum) values (p, s.events, body, s.last_sum, next_sum);
  update icd_governed.projects set last_sum = next_sum where project_id = p;
  return s.events;
end $$;

-- An error would undo the record of the attempt, so a refusal is an answer.
create function icd_governed.refuse(p bigint, tried text, why text) returns json language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  perform icd_governed.record(p, 'refused', json_build_object('tried', tried, 'why', why));
  return json_build_object('ok', false, 'why', case when icd_governed.may(p, 'read') then why else 'There is no such project for this account.' end);
end $$;

create function icd_governed.put_part(p bigint, part text, v json) returns void language sql set search_path = pg_catalog, pg_temp as $$
  insert into icd_workbench.project_parts (project_id, name, kind, value) values (p, part, 'value', v)
  on conflict (project_id, name) do update set kind = 'value', value = excluded.value
$$;

-- Whether a login wrote any of what the next release would add, the newest commit in any case.
create function icd_governed.is_author(p bigint, who oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from icd_governed.events e, icd_governed.projects s
    where e.project_id = p and s.project_id = p and e.action = 'commit'
      and ((e.data ->> 'commit')::integer = s.commit_no
        or (e.data ->> 'commit')::integer > coalesce((select max((r.data ->> 'commit')::integer) from icd_governed.events r where r.project_id = p and r.action = 'release'), 0))
      and who::bigint in (select x::bigint from json_array_elements_text(e.data -> 'authors') x))
$$;

-- The approvals that count now.
create function icd_governed.counting(p bigint) returns table (role text, number bigint, data json)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select e.data ->> 'role', e.number, e.data
  from icd_governed.events e join icd_governed.projects s on s.project_id = e.project_id
  where e.project_id = p and e.action = 'approve' and icd_governed.may(p, 'read')
    and (e.data ->> 'commit')::integer = s.commit_no and (e.data ->> 'policy')::integer = s.policy_no and (e.data ->> 'decisions')::integer = s.decisions_no
    and e.data ->> 'checksum' = s.checksum and e.data ->> 'role' = any (s.required)
    and icd_governed.holds(p, e.login::name, (e.data ->> 'loginId')::oid, 'review', e.data ->> 'role')
    and (s.self_approval or not icd_governed.is_author(p, (e.data ->> 'loginId')::oid))
    and not exists (select from icd_governed.events r where r.project_id = p and r.action = 'revoke' and (r.data ->> 'approval')::bigint = e.number)
$$;

-- What protect() sets up, as one sum: triggers, rules, policies and functions, and who may call them.
create function icd_governed.shape() returns text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with spaces as (select oid from pg_namespace where nspname in ('icd_workbench', 'icd_governed')),
  parts as (
    select 'trigger ' || t.tgenabled::text || pg_get_triggerdef(t.oid) as x from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace in (select oid from spaces) and not t.tgisinternal
    union all select format('rule %s %s', c.relname, r.rulename) from pg_rewrite r join pg_class c on c.oid = r.ev_class where c.relnamespace in (select oid from spaces) and c.relkind in ('r', 'p')
    union all select format('policy %s.%s %s %s %s %s %s %s', c.relnamespace::regnamespace, c.relname, l.polname, l.polcmd, l.polpermissive, (select string_agg(coalesce(a.rolname, 'public'), ',' order by a.rolname) from unnest(l.polroles) o left join pg_roles a on a.oid = o),
      pg_get_expr(l.polqual, l.polrelid), pg_get_expr(l.polwithcheck, l.polrelid)) from pg_policy l join pg_class c on c.oid = l.polrelid where c.relnamespace in (select oid from spaces)
    union all select format('function %s %s %s', pg_get_functiondef(f.oid), pg_get_userbyid(f.proowner),
      (select string_agg(case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end || a.is_grantable, ',' order by case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end collate "C") from aclexplode(f.proacl) a))
      from pg_proc f where f.pronamespace in (select oid from spaces) and f.prokind = 'f')
  select icd_governed.sum_of(string_agg(x, chr(10) order by x collate "C")) from parts
$$;

-- What in the setup would let someone past the rules. Approvals and releases are refused while there is anything.
create function icd_governed.problems(p bigint) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with mine as (select c.* from pg_class c where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace)),
  found as (
    select format('Table %s has no row security.', relname) as x from mine where relkind in ('r', 'p') and not relrowsecurity
    union all select format('View %s shows rows of every project.', relname) from mine where relkind = 'm' or relkind = 'v' and not coalesce('security_invoker=true' = any (reloptions), false)
    union all select format('%s %s does not belong to icd_owner.', case when relkind in ('v', 'm') then 'View' else 'Table' end, relname) from mine where relkind in ('r', 'p', 'v', 'm') and pg_get_userbyid(relowner) <> 'icd_owner'
    union all select format('Schema %s does not belong to icd_owner.', nspname) from pg_namespace where nspname in ('icd_workbench', 'icd_governed') and pg_get_userbyid(nspowner) <> 'icd_owner'
    -- With a trigger of their own, somebody could have the functions here do more than they say.
    union all select distinct format('Table %s can be emptied, or given triggers, by an account other than icd_owner.', relname) from mine cross join lateral aclexplode(relacl) a
      where relkind in ('r', 'p') and a.grantee <> relowner and a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
    union all select distinct format('An account other than icd_owner can add tables and functions to schema %s.', n.nspname) from pg_namespace n cross join lateral aclexplode(n.nspacl) a
      where n.nspname in ('icd_workbench', 'icd_governed') and a.grantee <> n.nspowner and a.privilege_type = 'CREATE'
    union all select 'Someone can sign in as icd_owner.' from pg_roles where rolname = 'icd_owner' and rolcanlogin
    union all select format('Trigger %s of %s is switched off.', t.tgname, c.relname) from pg_trigger t join mine c on c.oid = t.tgrelid where not t.tgisinternal and t.tgenabled = 'D'
    union all select 'The protection is not as it was set up. An administrator has to look at it, and set it up again.' from icd_governed.meta where shape <> icd_governed.shape()
    union all select distinct format('%s has a right here and is above the rules.', r.login) from icd_governed.rights r where r.project_id = p and icd_governed.above(r.login_id)
    union all select distinct format('The account %s is not the one the right was given to.', r.login) from icd_governed.rights r
      where r.project_id = p and not exists (select from pg_roles a where a.rolname = r.login and a.oid = r.login_id))
  select x from found where icd_governed.may(p, 'read')
$$;

-- What people do ---------------------------------------------------------------------------------

create function icd_governed.commit(p bigint, made_on integer, history_record json, content json) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects := icd_governed.enter(p);
  why text;
  now_sum text;
  who bigint[];
begin
  if s.project_id is null then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'edit') then return icd_governed.refuse(p, 'commit', 'This account may not edit.'); end if;
  now_sum := icd_governed.checksum(content);
  why := case
    when made_on is distinct from s.commit_no then 'Someone else committed first.'
    when not icd_governed.is_design(content) then 'There is no design to commit.'
    when not icd_governed.is_commit(history_record) then 'The commit is not one that ICD Workbench can read. It needs an ID, a label and a message.'
    when history_record ->> 'design' is distinct from now_sum then 'The commit names another checksum than the design has.'
    when exists (select from icd_workbench.history h where h.project_id = p and h.record = history_record ->> 'id') then 'There is a commit with this ID.'
  end;
  if why is not null then return icd_governed.refuse(p, 'commit', why); end if;
  insert into icd_workbench.history (project_id, record, position, data)
    select p, history_record ->> 'id', coalesce(min(position), 0) - 1, history_record from icd_workbench.history where project_id = p;
  perform icd_governed.put_part(p, 'committed', content);
  select array_agg(distinct x) into who from (select login_id::bigint from icd_governed.contributors where project_id = p
    union select oid::bigint from pg_roles where rolname = session_user) c (x);
  delete from icd_governed.contributors where project_id = p;
  update icd_governed.projects set commit_no = commit_no + 1, revision = history_record ->> 'rev', checksum = now_sum where project_id = p;
  return json_build_object('ok', true, 'event', icd_governed.record(p, 'commit', json_build_object('commit', s.commit_no + 1, 'id', history_record ->> 'id',
    'revision', history_record ->> 'rev', 'before', s.checksum, 'after', now_sum, 'authors', who, 'seal', icd_governed.sum_of(history_record::text))));
end $$;

create function icd_governed.approve(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, seen_decisions integer, as_role text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects := icd_governed.enter(p);
  wrong text := (select string_agg(x, ' ') from icd_governed.problems(p) x);
  why text;
begin
  if s.project_id is null then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  why := case
    when not icd_governed.may(p, 'review', as_role) then 'This account may not give this approval.'
    when wrong is not null then 'The database is not set up safely: ' || wrong
    when as_role is null or as_role <> all (s.required) then 'This approval is not asked for.'
    when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was reviewed.'
    when seen_policy is distinct from s.policy_no then 'The rules for approvals changed.'
    when seen_decisions is distinct from s.decisions_no then 'The accepted warnings changed.'
    when not s.self_approval and icd_governed.is_author(p, (select oid from pg_roles where rolname = session_user)) then 'Nobody approves their own work in this project.'
    when exists (select from icd_governed.counting(p) c where c.role = as_role) then 'This approval was given already.'
  end;
  if why is not null then return icd_governed.refuse(p, 'approve', why); end if;
  return json_build_object('ok', true, 'event', icd_governed.record(p, 'approve', json_build_object('role', as_role, 'commit', s.commit_no, 'revision', s.revision,
    'checksum', s.checksum, 'policy', s.policy_no, 'decisions', s.decisions_no)));
end $$;

-- By whoever gave it, or by a manager.
create function icd_governed.revoke_approval(p bigint, approval bigint, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects := icd_governed.enter(p);
  given icd_governed.events;
  why text;
begin
  if s.project_id is null then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  select * into given from icd_governed.events e where e.project_id = p and e.number = approval and e.action = 'approve';
  why := case
    when not (icd_governed.may(p, 'manage') or coalesce(given.login = session_user and icd_governed.may(p, 'review', given.data ->> 'role'), false)) then 'This account may not revoke this approval.'
    when given.number is null then 'There is no such approval.'
    when coalesce(btrim(reason), '') = '' then 'Give a reason.'
    when exists (select from icd_governed.events r where r.project_id = p and r.action = 'revoke' and (r.data ->> 'approval')::bigint = approval) then 'It is revoked already.'
  end;
  if why is not null then return icd_governed.refuse(p, 'revoke', why); end if;
  return json_build_object('ok', true, 'event', icd_governed.record(p, 'revoke', json_build_object('approval', approval, 'reason', reason)));
end $$;

-- The content comes from the database and not from the caller. What the checks found is what the caller says: the server cannot run them.
create function icd_governed.release(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, release_label text, validation json, generator text, next_label text default null) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects := icd_governed.enter(p);
  wrong text := (select string_agg(x, ' ') from icd_governed.problems(p) x);
  why text;
  missing text;
  content json;
  body json;
begin
  if s.project_id is null then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'release') then return icd_governed.refuse(p, 'release', 'This account may not release.'); end if;
  release_label := regexp_replace(release_label, '^\s+|\s+$', '', 'g');
  select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
  select string_agg(r, ', ') into missing from unnest(s.required) r where r not in (select c.role from icd_governed.counting(p) c);
  why := case
    when wrong is not null then 'The database is not set up safely: ' || wrong
    when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was looked at.'
    when seen_policy is distinct from s.policy_no then 'The rules for approvals changed.'
    when missing is not null then 'These approvals are missing: ' || missing || '.'
    when coalesce(release_label, '') = '' or release_label ~ '[[:cntrl:]]' then 'Give the release a label.'
    when not icd_governed.is_validation(validation) or generator is null then 'Say what the checks found, and which program made the release.'
    when exists (select from icd_workbench.baselines b where b.project_id = p and lower(btrim(b.record)) = lower(release_label)) then 'This label was used before.'
    when icd_governed.checksum(content) is distinct from s.checksum then 'The committed design was changed without a commit.'
  end;
  if why is not null then return icd_governed.refuse(p, 'release', why); end if;
  select row_to_json(x) into body from (select release_label as label, 4 as format, 'Released' as state, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as date,
    release_label || '-' || s.revision || '-' || left(s.checksum, 12) as id, s.revision as revision, session_user as actor, s.checksum as checksum, release.generator as generator, release.validation as validation,
    json_build_object('given', (select json_agg(json_build_object('role', c.role, 'name', c.data ->> 'login', 'date', c.data ->> 'at', 'revision', s.revision, 'checksum', s.checksum, 'event', c.number)) from icd_governed.counting(p) c), 'missing', '[]'::json) as approvals,
    content as snapshot) x;
  insert into icd_workbench.baselines (project_id, record, position, data) select p, release_label, coalesce(min(position), 0) - 1, body from icd_workbench.baselines where project_id = p;
  perform icd_governed.put_part(p, 'baseline', to_json(release_label));
  perform icd_governed.put_part(p, 'baselineLabel', to_json('Baseline ' || release_label || ' + working copy'));
  if next_label <> '' then perform icd_governed.put_part(p, 'nextRelease', to_json(next_label)); end if;
  return json_build_object('ok', true, 'event', icd_governed.record(p, 'release', json_build_object('label', release_label, 'commit', s.commit_no, 'revision', s.revision, 'checksum', s.checksum,
    'policy', s.policy_no, 'decisions', s.decisions_no, 'approvals', (select json_agg(c.number) from icd_governed.counting(p) c), 'seal', icd_governed.sum_of(body::text))));
end $$;

-- Accepts a warning, or takes that back when "decision" is null.
create function icd_governed.decide(p bigint, about text, decision json, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects := icd_governed.enter(p);
  was json;
begin
  if json_typeof(decision) = 'null' then decision := null; end if;
  if s.project_id is null then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'edit') then return icd_governed.refuse(p, 'decide', 'This account may not edit.'); end if;
  if coalesce(about, '') = '' or coalesce(btrim(reason), '') = '' or decision is not null and (not icd_governed.is_decision(decision) or (decision ->> 'finding') is distinct from about) then return icd_governed.refuse(p, 'decide', 'Say what is decided, and why.'); end if;
  delete from icd_workbench.dispositions d where d.project_id = p and d.record = about returning d.data into was;
  if decision is not null then
    insert into icd_workbench.dispositions (project_id, record, position, data) select p, about, coalesce(max(position), 0) + 1, decision from icd_workbench.dispositions where project_id = p;
  end if;
  update icd_governed.projects set decisions_no = decisions_no + 1 where project_id = p;
  return json_build_object('ok', true, 'event', icd_governed.record(p, 'decide', json_build_object('decisions', s.decisions_no + 1, 'about', about, 'before', was, 'after', decision, 'reason', reason)));
end $$;

create function icd_governed.set_policy(p bigint, roles text[], allow_self boolean, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects := icd_governed.enter(p);
begin
  if s.project_id is null then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'manage') then return icd_governed.refuse(p, 'policy', 'This account may not change the rules.'); end if;
  if coalesce(cardinality(roles), 0) = 0 or allow_self is null or coalesce(btrim(reason), '') = '' or exists (select from unnest(roles) r where coalesce(btrim(r), '') = '') then
    return icd_governed.refuse(p, 'policy', 'Name at least one approval, and give a reason.');
  end if;
  update icd_governed.projects set policy_no = policy_no + 1, required = roles, self_approval = allow_self where project_id = p;
  perform icd_governed.put_part(p, 'approvals', to_json(roles));
  return json_build_object('ok', true, 'event', icd_governed.record(p, 'policy', json_build_object('policy', s.policy_no + 1, 'required', roles, 'selfApproval', allow_self,
    'before', json_build_object('required', s.required, 'selfApproval', s.self_approval), 'reason', reason)));
end $$;

create function icd_governed.set_right(p bigint, who name, wanted text, as_role text, give boolean, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects := icd_governed.enter(p);
  a pg_catalog.pg_roles;
begin
  if s.project_id is null then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'manage') then return icd_governed.refuse(p, 'right', 'This account may not give or take rights.'); end if;
  as_role := coalesce(as_role, '');
  select * into a from pg_catalog.pg_roles r where r.rolname = who;
  if give is null or coalesce(btrim(reason), '') = '' or wanted is null or wanted not in ('read', 'edit', 'review', 'release', 'manage') or (wanted = 'review') <> (as_role <> '') then
    return icd_governed.refuse(p, 'right', 'Say which right, and why.');
  end if;
  if give and (a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid)) then
    return icd_governed.refuse(p, 'right', 'This account cannot have rights here.');
  end if;
  if not give and wanted = 'manage' and not exists (select from icd_governed.rights r where r.project_id = p and r.what = 'manage' and r.login <> who) then
    return icd_governed.refuse(p, 'right', 'A governed project needs a project manager. Give someone else that right first.');
  end if;
  delete from icd_governed.rights r where r.project_id = p and r.login = who and r.what = wanted and r.role = as_role;
  if give then insert into icd_governed.rights values (p, who, a.oid, wanted, as_role); end if;
  return json_build_object('ok', true, 'event', icd_governed.record(p, 'right', json_build_object('to', who, 'toId', a.oid::bigint, 'right', wanted, 'role', as_role, 'given', give, 'reason', reason)));
end $$;

-- For the administrator: moves a project over. What was recorded before is sealed as it is, and marked as not verified.
create function icd_governed.govern(p bigint, manager name, roles text[], allow_self boolean, reason text) returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  content json;
  a pg_catalog.pg_roles;
begin
  perform from icd_workbench.projects where id = p for update;
  if not found then raise exception 'There is no such project.'; end if;
  select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
  if not icd_governed.is_design(content) or not exists (select from icd_workbench.projects where id = p and format in (4, 5))
    or not exists (select from icd_workbench.project_parts where project_id = p and name = 'oldNames') then
    raise exception 'This project is of an older form, or was not stored by this version. Open it in ICD Workbench and save it first.';
  end if;
  if coalesce(cardinality(roles), 0) = 0 or exists (select from unnest(roles) r where coalesce(btrim(r), '') = '') or allow_self is null or coalesce(btrim(reason), '') = '' then raise exception 'Name at least one approval, say whether people may approve their own work, and give a reason.'; end if;
  select * into a from pg_catalog.pg_roles r where r.rolname = manager;
  if a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid) then raise exception 'The account % cannot be the project manager: it does not exist, cannot sign in, or is above the rules.', manager; end if;
  -- The parts that say where the records are. One that is not there yet would leave the records unread.
  insert into icd_workbench.project_parts (project_id, name, kind) select p, x, 'list' from unnest('{history,baselines,dispositions,approvalRecords}'::text[]) x on conflict (project_id, name) do nothing;
  if exists (select from icd_workbench.project_parts where project_id = p and name in ('history', 'baselines', 'dispositions', 'approvalRecords') and kind <> 'list') then raise exception 'The records of this project are not stored as lists. It cannot be governed.'; end if;
  -- A version of the workbench that does not know governed projects leaves one with this number alone.
  update icd_workbench.projects set format = format + 1000 where id = p;
  insert into icd_governed.projects (project_id, events, revision, checksum, required, self_approval)
    values (p, 1, coalesce((select data ->> 'rev' from icd_workbench.history where project_id = p order by position limit 1), 'r0'), icd_governed.checksum(content), roles, allow_self);
  insert into icd_governed.rights values (p, manager, a.oid, 'manage', '');
  perform icd_governed.put_part(p, 'approvals', to_json(roles));
  perform icd_governed.put_part(p, 'missingApprovals', '"block"');
  perform icd_governed.record(p, 'governed', (select row_to_json(x) from (select reason, manager, 1 as commit, 1 as policy, roles as required, allow_self as "selfApproval",
    (select checksum from icd_governed.projects where project_id = p) as after, false as verified,
    (select coalesce(json_agg(json_build_object('in', o.t, 'record', o.record, 'copy', o.copy, 'seal', icd_governed.sum_of(o.data::text)) order by o.t, o.record, o.copy), '[]') from (
      select 'history' as t, record, copy, data from icd_workbench.history where project_id = p
      union all select 'baselines', record, copy, data from icd_workbench.baselines where project_id = p
      union all select 'approval_records', record, copy, data from icd_workbench.approval_records where project_id = p
      union all select 'dispositions', record, copy, data from icd_workbench.dispositions where project_id = p) o) as earlier) x));
end $$;

-- For the workbench: how a governed project stands for the account that asks. Null for another project, and for one it may not read.
create function icd_governed.standing(project_name text) returns json
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select json_build_object('format', (select format from icd_governed.meta), 'project', s.project_id, 'events', s.events, 'commit', s.commit_no, 'policy', s.policy_no, 'decisions', s.decisions_no,
    'mayEdit', icd_governed.may(s.project_id, 'edit'),
    'approvals', (select coalesce(json_agg(json_build_object('event', e.number, 'role', e.data ->> 'role', 'name', e.login, 'date', e.at, 'revision', e.data ->> 'revision', 'checksum', e.data ->> 'checksum',
        'counts', e.number in (select c.number from icd_governed.counting(s.project_id) c)) order by e.number desc), '[]')
      from icd_governed.events e where e.project_id = s.project_id and e.action = 'approve'
        and not exists (select from icd_governed.events r where r.project_id = s.project_id and r.action = 'revoke' and (r.data ->> 'approval')::bigint = e.number)))
  from icd_governed.projects s join icd_workbench.projects w on w.id = s.project_id where w.name = project_name and icd_governed.may(s.project_id, 'read')
$$;

-- What does not fit together. "known" is a number and a sum from an export that was kept elsewhere: without one, somebody
-- who may change everything can work all sums out again.
create function icd_governed.verify(p bigint, known_number bigint default null, known_sum text default null) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with mine as (select * from icd_governed.events where project_id = p and icd_governed.may(p, 'read')),
  sealed as (
    select 'history' as t, data ->> 'id' as record, 0 as copy, data ->> 'seal' as seal from mine where action = 'commit'
    union all select 'baselines', data ->> 'label', 0, data ->> 'seal' from mine where action = 'release'
    union all select x ->> 'in', x ->> 'record', (x ->> 'copy')::integer, x ->> 'seal' from mine, json_array_elements(data -> 'earlier') x where action = 'governed' and x ->> 'in' <> 'dispositions'),
  held as (
    select 'history' as t, record, copy, data from icd_workbench.history where project_id = p
    union all select 'baselines', record, copy, data from icd_workbench.baselines where project_id = p
    union all select 'approval_records', record, copy, data from icd_workbench.approval_records where project_id = p)
  select 'This account may not read the project.' where icd_governed.may(p, 'read') is not true
  union all select format('Event %s was changed.', number) from mine where sum <> icd_governed.sum_of(previous || data::text) or (data ->> 'number')::bigint <> number
  union all select format('Event %s does not follow the one before.', number) from (select *, lag(sum, 1, '') over (order by number) as before, row_number() over (order by number) as place from mine) x where previous <> before or place <> number
  union all select 'The last event is missing.' from icd_governed.projects s where s.project_id = p and exists (select from mine) and s.last_sum is distinct from (select sum from mine order by number desc limit 1)
  union all select format('Event %s is not the one that was exported.', known_number) where known_number is not null and not exists (select from mine where number = known_number and sum = known_sum)
  union all select format('%s %s was changed or removed.', s.t, s.record) from sealed s left join held h using (t, record, copy) where icd_governed.may(p, 'read') and (h.data is null or icd_governed.sum_of(h.data::text) <> s.seal)
  union all select format('%s %s was added without an event.', h.t, h.record) from held h left join sealed s using (t, record, copy) where icd_governed.may(p, 'read') and s.seal is null
  union all select 'The committed design is not the one of the last commit.' from icd_governed.projects s join icd_workbench.project_parts c on c.project_id = p and c.name = 'committed'
    where s.project_id = p and icd_governed.may(p, 'read') and (icd_governed.checksum(c.value) <> s.checksum
      or s.checksum is distinct from (select data ->> 'after' from mine where action in ('commit', 'governed') order by number desc limit 1))
  union all select 'The rules are not the ones that were last set.' from icd_governed.projects s where s.project_id = p and exists (select from mine)
    and (to_json(s.required)::text || s.self_approval) is distinct from (select (data -> 'required')::text || (data ->> 'selfApproval') from mine where action in ('policy', 'governed') order by number desc limit 1)
$$;

-- What the server does by itself -----------------------------------------------------------------

-- Runs as the owner, so that it sees every governed project, whoever writes.
create function icd_governed.keep() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if tg_table_schema = 'icd_workbench' then
    if tg_op = 'TRUNCATE' then
      if not exists (select from icd_governed.projects) then return null; end if;
    elsif not exists (select from icd_governed.projects g where g.project_id = old.project_id or tg_op = 'UPDATE' and g.project_id = new.project_id) then
      return case tg_op when 'DELETE' then old else new end;
    end if;
  end if;
  raise exception '% of % is not allowed: these records stay as they are.', tg_op, tg_table_name using errcode = '42501';
end $$;

-- Who wrote to the working copy. A row that is moved from one project to another is written in both.
create function icd_governed.contributed() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  me oid := (select oid from pg_roles where rolname = session_user);
begin
  insert into icd_governed.contributors select distinct c.project_id, me from changed c join icd_governed.projects g using (project_id) on conflict do nothing;
  if tg_op = 'UPDATE' then insert into icd_governed.contributors select distinct c.project_id, me from arrived c join icd_governed.projects g using (project_id) on conflict do nothing; end if;
  return null;
end $$;

create function icd_governed.saved() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select from icd_governed.projects g where g.project_id = old.id) then
    if new.id <> old.id or new.name <> old.name then raise exception 'A governed project keeps its name.' using errcode = '42501'; end if;
    if new.format not between 1001 and 1999 then raise exception 'A governed project stays one.' using errcode = '42501'; end if;
    new.saved_by := session_user;
    new.saved_at := now();
  end if;
  return new;
end $$;

-- Sets up owners, row security, triggers and rights on the tables that are there. It has to run again when a new form of them
-- brings more: the workbench does that in the same transaction. Each governed project then gets an event.
create function icd_governed.protect() returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  t record;
  g record;
  editable text;
begin
  -- A trigger or a rule of somebody else would run with the rights of icd_owner. Whoever made it has to take it away first.
  for t in select c.oid::regclass as name, x.what from pg_class c join (
      select tgrelid as rel, 'trigger ' || tgname as what from pg_trigger r join pg_proc f on f.oid = r.tgfoid where not r.tgisinternal and f.pronamespace <> 'icd_governed'::regnamespace
      union all select ev_class, 'rule ' || rulename from pg_rewrite w join pg_class k on k.oid = w.ev_class where k.relkind in ('r', 'p')) x on x.rel = c.oid
    where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    raise exception 'Table % has a % that is not part of ICD Workbench. Remove it first. Nothing was changed.', t.name, t.what;
  end loop;

  -- Owners. The schemas first, as an owner of a table needs the right to add to its schema.
  for t in select nspname as name from pg_namespace where nspname in ('icd_workbench', 'icd_governed') and pg_get_userbyid(nspowner) <> 'icd_owner' loop
    execute format('alter schema %I owner to icd_owner', t.name);
  end loop;
  for t in select c.oid::regclass as name, c.relkind from pg_class c where c.relkind in ('r', 'v') and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and pg_get_userbyid(c.relowner) <> 'icd_owner' loop
    execute format('alter %s %s owner to icd_owner', case t.relkind when 'v' then 'view' else 'table' end, t.name);
  end loop;
  for t in select f.oid::regprocedure as name from pg_proc f where f.pronamespace = 'icd_governed'::regnamespace and pg_get_userbyid(f.proowner) <> 'icd_owner' loop
    execute format('alter function %s owner to icd_owner', t.name);
  end loop;

  for t in select c.oid, c.relname as name, c.relnamespace::regnamespace as s from pg_class c where c.relkind = 'r' and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    execute format('alter table %s.%I enable row level security', t.s, t.name);
    for g in select polname as name from pg_policy where polrelid = t.oid loop execute format('drop policy %I on %s.%I', g.name, t.s, t.name); end loop;
    if t.name = 'meta' then
      execute format('create policy seen on %s.%I for select using (true)', t.s, t.name);
      continue;
    end if;
    execute format('create policy seen on %s.%I for select using (%I <> all ((select icd_governed.shut(''read''))::bigint[]))', t.s, t.name, case when t.s::text = 'icd_workbench' and t.name = 'projects' then 'id' else 'project_id' end);
    continue when t.s::text = 'icd_governed';
    editable := case
      when t.name = 'projects' then 'id <> all ((select icd_governed.shut(''edit''))::bigint[])'
      when t.name in ('history', 'baselines', 'approval_records', 'dispositions') then 'project_id <> all ((select icd_governed.shut(''none''))::bigint[])'
      -- A part says in which form a collection is held, so whoever writes the row "baselines" decides what is read as the releases.
      when t.name = 'project_parts' then 'project_id <> all ((select icd_governed.shut(''none''))::bigint[]) or project_id <> all ((select icd_governed.shut(''edit''))::bigint[])
        and name not in (''history'', ''committed'', ''baselines'', ''baseline'', ''baselineLabel'', ''approvalRecords'', ''dispositions'', ''approvals'', ''missingApprovals'', ''oldNames'')'
      else 'project_id <> all ((select icd_governed.shut(''edit''))::bigint[])' end;
    execute format('create policy added on icd_workbench.%I for insert with check (%s)', t.name, editable);
    execute format('create policy changed on icd_workbench.%I for update using (%s) with check (%s)', t.name, editable, editable);
    execute format('create policy removed on icd_workbench.%I for delete using (%s)', t.name, case when t.name = 'projects' then 'id <> all ((select icd_governed.shut(''none''))::bigint[])' else editable end);
    execute format('create or replace trigger keep_all before truncate on icd_workbench.%I for each statement execute function icd_governed.keep()', t.name);
    if t.name = 'projects' then
      create or replace trigger saved before update on icd_workbench.projects for each row execute function icd_governed.saved();
    elsif t.name in ('history', 'baselines', 'approval_records') then
      execute format('create or replace trigger keep before update or delete on icd_workbench.%I for each row execute function icd_governed.keep()', t.name);
    -- Marks go along with other changes, and targets, bindings and configurations are in no commit: whoever writes those is not an author of the design.
    elsif t.name not in ('dispositions', 'last_changed', 'integration_records') then
      execute format('create or replace trigger contributed_new after insert on icd_workbench.%I referencing new table as changed for each statement when (current_user <> ''icd_owner'') execute function icd_governed.contributed()', t.name);
      execute format('create or replace trigger contributed_change after update on icd_workbench.%I referencing old table as changed new table as arrived for each statement when (current_user <> ''icd_owner'') execute function icd_governed.contributed()', t.name);
      execute format('create or replace trigger contributed_gone after delete on icd_workbench.%I referencing old table as changed for each statement when (current_user <> ''icd_owner'') execute function icd_governed.contributed()', t.name);
    end if;
  end loop;
  create or replace trigger keep before update or delete on icd_governed.events for each row execute function icd_governed.keep();
  create or replace trigger keep_all before truncate on icd_governed.events for each statement execute function icd_governed.keep();
  -- Without this a view reads as its owner, whom row security does not hold.
  for t in select c.relname as name from pg_class c where c.relkind = 'v' and c.relnamespace = 'icd_workbench'::regnamespace loop
    execute format('alter view icd_workbench.%I set (security_invoker = true)', t.name);
  end loop;

  -- Rights that were given before stay, but for those that lead past the rules: emptying a table, triggers, and more tables.
  for t in select c.oid::regclass as name, a.privilege_type as what, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.relkind = 'r' and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and a.grantee <> c.relowner
      and (a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE') or a.privilege_type <> 'SELECT' and (c.relname = 'meta' or c.relnamespace = 'icd_governed'::regnamespace)) loop
    execute format('revoke %s on %s from %s cascade', t.what, t.name, t.whom);
  end loop;
  for t in select n.nspname as name, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom from pg_namespace n cross join lateral aclexplode(n.nspacl) a
    where n.nspname in ('icd_workbench', 'icd_governed') and a.grantee <> n.nspowner and a.privilege_type = 'CREATE' loop
    execute format('revoke create on schema %I from %s cascade', t.name, t.whom);
  end loop;
  for t in select distinct f.oid::regprocedure as name, case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom
    from pg_proc f cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a where f.pronamespace = 'icd_governed'::regnamespace and a.grantee <> f.proowner loop
    execute format('revoke all on function %s from %s cascade', t.name, t.whom);
  end loop;

  grant usage on schema icd_workbench, icd_governed to icd_members;
  grant select, insert, update, delete on all tables in schema icd_workbench to icd_members;
  revoke insert, update, delete on icd_workbench.meta from icd_members;
  grant select on all tables in schema icd_governed to icd_members;
  -- To everybody, as row security and the workbench ask for it in every project.
  grant usage on schema icd_governed to public;
  grant select on icd_governed.meta to public;
  grant execute on function icd_governed.shut(text), icd_governed.standing(text) to public;
  grant execute on function icd_governed.may(bigint, text, text), icd_governed.counting(bigint), icd_governed.problems(bigint), icd_governed.verify(bigint, bigint, text),
    icd_governed.commit(bigint, integer, json, json), icd_governed.approve(bigint, integer, text, integer, integer, text), icd_governed.revoke_approval(bigint, bigint, text),
    icd_governed.release(bigint, integer, text, integer, text, json, text, text), icd_governed.decide(bigint, text, json, text),
    icd_governed.set_policy(bigint, text[], boolean, text), icd_governed.set_right(bigint, name, text, text, boolean, text) to icd_members;

  update icd_governed.meta set shape = icd_governed.shape();
  for g in select project_id from icd_governed.projects order by project_id loop
    perform icd_governed.enter(g.project_id);
    perform icd_governed.record(g.project_id, 'protected', (select json_build_object('tables', m.format, 'protection', n.format, 'shape', n.shape) from icd_workbench.meta m, icd_governed.meta n));
  end loop;
end $$;
select icd_governed.protect();
`;

const FORMS = [FORM_1];

/** The form of the protection this version knows. It is numbered apart from the tables. */
export const PROTECTION_FORMAT = FORMS.length;

/** Added to the form of a project when it is governed, so that a version which does not know governed projects leaves it alone. */
export const GOVERNED_FROM = 1000;

/** What an administrator runs, in one transaction, on a database whose tables are up to date. */
export const protectionScript = (): string => `begin;\n\n${FORMS.join('\n')}\ncommit;\n`;
