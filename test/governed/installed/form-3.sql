do $$
declare
  t record;
  top bigint;
begin
  if (select format from icd_governed.meta) is distinct from 2 then raise exception 'This step is for form 2 of the protection, and this database has another. Nothing was changed.'; end if;
  -- shut() closes up to the highest number of a governed project, so new ones have to come after it. Unlike setval() this goes back with the
  -- transaction. nextval() has the server take the number as given.
  select max(project_id) into top from icd_governed.projects;
  if top > coalesce(pg_sequence_last_value(pg_get_serial_sequence('icd_workbench.projects', 'id')::regclass), 0) then
    if top > 4503599627370496 then
      raise exception 'The governed project "%" has the number %, which did not come from the server and leaves too few for new projects. Copy the project into another database with "ICD Workbench: Copy Project", and govern the copy there. Nothing was changed, and this database goes on as it is.', (select name from icd_workbench.projects where id = top), top;
    end if;
    select max(id) into top from icd_workbench.projects where id <= 4503599627370496;
    execute format('alter table icd_workbench.projects alter column id restart with %s', top);
    perform nextval(pg_get_serial_sequence('icd_workbench.projects', 'id')::regclass);
  end if;
  -- They rest on the function that is made anew below. protect() makes them again, before this transaction ends.
  for t in select l.polname as name, l.polrelid::regclass as rel from pg_catalog.pg_policy l join pg_catalog.pg_class c on c.oid = l.polrelid where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    execute format('drop policy %I on %s', t.name, t.rel);
  end loop;
end $$;
drop function icd_governed.shut(text);

-- The numbers of projects that are closed to this login, up to the highest of a governed one: all but those of projects that are not
-- governed, and of governed ones in which the login has the right. 'none' closes every governed project. A number of a project that was
-- removed, or never came to be, is among them as well, so that nobody learns from it which governed projects there are.
-- Everybody who can connect to the database may ask, also an account without any role, and learns how high these numbers go.
create function icd_governed.shut(wanted text) returns int8multirange
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce((select int8multirange(int8range(null, max(g.project_id), '[]')) - coalesce((select range_agg(int8range(w.id, w.id, '[]')) from icd_workbench.projects w
      where w.id <= (select max(project_id) from icd_governed.projects) and (not exists (select from icd_governed.projects x where x.project_id = w.id) or wanted <> 'none' and icd_governed.may(w.id, wanted))), '{}')
    from icd_governed.projects g having count(*) > 0), '{}')
$$;

-- How an account comes by a role: the role that it was given itself, and then each step, with who granted it. The shortest way. Null when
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
    union all select t.oid, 2, n.what from taken t join (values ('icd_owner', 'owns all that is protected'), ('pg_execute_server_program', 'can run programs on the server'), ('pg_write_server_files', 'can write files on the server'), ('pg_read_server_files', 'can read files on the server'), ('pg_create_subscription', 'can have the server write what another server sends'), ('pg_maintain', 'can lock and rebuild every table'), ('pg_write_all_data', 'can write to every table'), ('pg_read_all_data', 'can read every table, also where the server keeps passwords')) n (name, what) on n.name = t.rolname
    union all select t.oid, 3, 'owns this database' from taken t join pg_catalog.pg_database d on d.datdba = t.oid where d.datname = current_database()
    -- A setting can be given to everybody too.
    union all select t.oid, 4, format('may set %s%s%s%s', p.parname, case when a.privilege_type = 'SET' then '' else ' for the whole server' end, case when a.grantee = 0 then ', as everybody may' else '' end, case when a.grantor = 10 then '' else ', granted by ' || pg_get_userbyid(a.grantor) end)
      from taken t cross join pg_catalog.pg_parameter_acl p cross join lateral aclexplode(p.paracl) a where a.grantee in (t.oid, 0) and (a.privilege_type <> 'SET' or p.parname in ('session_replication_role', 'allow_system_table_mods', 'session_preload_libraries', 'dynamic_library_path', 'extension_control_path', 'extension_destdir', 'output_plugin_libraries', 'plperl.on_plperl_init', 'plperl.on_plperlu_init', 'pltcl.start_proc', 'pltclu.start_proc'))
    union all select who, 5, format('works with session_replication_role = replica, which switches the triggers off, set for %s%s', case when s.setrole = 0 then 'every account' else 'this account' end, case when s.setdatabase = 0 then '' else ' in this database' end) from pg_catalog.pg_db_role_setting s cross join lateral unnest(s.setconfig) c
      where s.setrole in (who, 0) and (s.setdatabase = 0 or s.setdatabase = (select d.oid from pg_catalog.pg_database d where d.datname = current_database())) and lower(c) = 'session_replication_role=replica'
    -- As they were given, so that the role is named that holds the right, and not one that inherits it.
    union all select t.oid, 6, format('may write to %s%s%s', c.oid::regclass, case when a.grantee = 0 then ', as everybody may' else '' end, case when a.grantor = c.relowner then '' else ', granted by ' || pg_get_userbyid(a.grantor) end) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a join taken t on a.grantee in (t.oid, 0)
      where c.relnamespace = 'icd_governed'::regnamespace and c.relkind = 'r' and a.privilege_type <> 'SELECT'
    union all select t.oid, 7, format('may read %s, where the server keeps passwords or values of every table%s%s', c.relname, case when a.grantee = 0 then ', as everybody may' else '' end, case when a.grantor = c.relowner then '' else ', granted by ' || pg_get_userbyid(a.grantor) end)
      from (select relname, relacl as acl, relnamespace, relowner from pg_catalog.pg_class union all select k.relname, b.attacl, k.relnamespace, k.relowner from pg_catalog.pg_attribute b join pg_catalog.pg_class k on k.oid = b.attrelid) c cross join lateral aclexplode(c.acl) a join taken t on a.grantee in (t.oid, 0)
      where c.relnamespace = 'pg_catalog'::regnamespace and c.relname in ('pg_authid', 'pg_shadow', 'pg_statistic', 'pg_statistic_ext_data') and a.privilege_type = 'SELECT'
    union all select t.oid, 8, format('may call %s, which reaches files on the server%s%s', f.oid::regprocedure, case when a.grantee = 0 then ', as everybody may' else '' end, case when a.grantor = f.proowner then '' else ', granted by ' || pg_get_userbyid(a.grantor) end)
      from pg_catalog.pg_proc f cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a join taken t on a.grantee in (t.oid, 0)
      where f.pronamespace = 'pg_catalog'::regnamespace and f.proname in ('lo_export', 'lo_import', 'pg_read_binary_file', 'pg_read_file'))
  -- What a role holds, everybody in it has, and everybody in each role on the way there.
  select case when x.role = who then 'it ' || x.what else format('it can take on the role %s%s, which %s', x.rolname, ' (' || array_to_string(w.steps[2:], '; ') || ')', x.what)
      || case when cardinality(w.steps) > 2 then format('; so can everybody else in the role %s', w.steps[1]) else '' end end
    from (select f.role, f.what, r.rolname from found f join pg_catalog.pg_roles r on r.oid = f.role order by f.place, f.role <> who, r.rolname, f.what limit 1) x
      cross join lateral (select icd_governed.way(who, x.role)) w (steps)
$$;

create or replace function icd_governed.above(who oid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select icd_governed.above_by(who) is not null
$$;

alter table icd_governed.contributors add column first_after bigint default 0, add column last_after bigint default 0, drop constraint contributors_pkey, add primary key (project_id, login_id, login);
alter table icd_governed.contributors alter column first_after drop default, alter column last_after drop default;

-- The authors of what the next release would add, the newest commit in any case, as they were recorded, and the accounts that an administrator named
-- for them. With "edits" also those of edits that no commit holds yet. What was written under one name and number can be by
-- several people after each other. "first" is the event after which the first of it came, and "last" that of the newest. Each answer after "first" adds its account, as
-- something can be by that person. Only one after "last" settles all of it: see strangers().
create function icd_governed.authors(p bigint, edits boolean) returns table (login text, id bigint, first bigint, last bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  with recursive named as materialized (select e.number, x ->> 'login' as login, (x ->> 'loginId')::bigint as id, x ->> 'to' as new_login, (x ->> 'toId')::bigint as new_id
    from icd_governed.events e cross join lateral json_array_elements(e.data -> 'accounts') x where e.project_id = p and e.action = 'confirmed' and x ->> 'toId' is not null),
  found (login, id, first, last) as (
    (select x ->> 'login', (x ->> 'loginId')::bigint, coalesce(m.first, e.number), case when x ->> 'login' = e.login and x ->> 'loginId' = e.data ->> 'loginId' then e.number else coalesce(m.last, e.number) end
      from icd_governed.events e join icd_governed.projects s on s.project_id = e.project_id cross join lateral json_array_elements(e.data -> 'authors') x
      left join lateral (select (n ->> 'firstAfter')::bigint as first, (n ->> 'lastAfter')::bigint as last from json_array_elements(case when json_typeof(e.data -> 'noted') = 'array' then e.data -> 'noted' else '[]' end) n
        where n ->> 'login' = x ->> 'login' and n ->> 'loginId' = x ->> 'loginId') m on true
      where e.project_id = p and e.action = 'commit' and ((e.data ->> 'commit')::integer = s.commit_no
        or (e.data ->> 'commit')::integer > coalesce((select max((r.data ->> 'commit')::integer) from icd_governed.events r where r.project_id = p and r.action = 'release'), 0))
    union select c.login::text, c.login_id::bigint, coalesce(c.first_after, 0), coalesce(c.last_after, 0) from icd_governed.contributors c where edits and c.project_id = p)
    union select n.new_login, n.new_id, n.number, n.number from found f join named n on n.login = f.login and n.id = f.id and n.number > f.first)
  select f.login, f.id, f.first, f.last from found f
$$;

create or replace function icd_governed.is_author(p bigint, who oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  -- By name and number together. Where an author has no such account here, approvals wait: see strangers().
  select exists (select from icd_governed.authors(p, false) x join pg_catalog.pg_roles a on a.oid::bigint = x.id and a.rolname::text = x.login where a.oid = who)
$$;

-- The authors that no account here has the name and the number of, until an administrator has said whose they are. That nobody has an account any
-- more holds as long as nobody comes to the name or the number who was not named then.
create function icd_governed.strangers(p bigint, edits boolean) returns table (login text, id bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  select distinct x.login, x.id from icd_governed.authors(p, edits) x
  where not exists (select from pg_catalog.pg_roles a where a.oid::bigint = x.id and a.rolname::text = x.login)
    and not exists (select from icd_governed.events e cross join lateral json_array_elements(e.data -> 'accounts') y
      where e.project_id = p and e.action = 'confirmed' and e.number > x.last and y ->> 'login' = x.login and (y ->> 'loginId')::bigint = x.id and (y ->> 'toId' is not null
        or not exists (select from pg_catalog.pg_roles a where (a.oid::bigint = x.id or a.rolname::text = x.login)
          and not exists (select from json_array_elements(y -> 'others') o where o ->> 'login' = a.rolname::text and (o ->> 'loginId')::bigint = a.oid::bigint))))
$$;

-- For the administrator, in all governed projects at once: whose account here an author is. "answers" is a list with the recorded name and number of each and
-- the name of the account that the same person has here: '[{"name": "ann", "number": 16390, "is": "anna"}]'. Null in "is" says that the person has none any more.
-- Accounts here with that name or that number are then named in "others", as those of other people. It only adds authors, and changes no right. It
-- gives the authors before and after, by the names of accounts here.
create function icd_governed.confirm(answers jsonb, reason text) returns table (project text, authors_before text, authors_after text) language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  bad text;
  who json;
  g record;
begin
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  -- In the order that every act has.
  perform from icd_workbench.projects w where w.id in (select s.project_id from icd_governed.projects s) order by w.id for share;
  perform from icd_governed.projects s order by s.project_id for update;
  if icd_governed.blank(reason) or length(reason) > 10000 then raise exception 'Give a reason of at most 10,000 characters. Nothing was changed.'; end if;
  -- In steps, as the server may look at parts of one condition in any order.
  bad := 'Give a list with the "name" and the "number" of each author as they are recorded, and in "is" the name of an account here, or null. With null, "others" can have a list of names. Nothing was changed.';
  if jsonb_typeof(answers) is distinct from 'array' then raise exception '%', bad; end if;
  if jsonb_array_length(answers) = 0 or exists (select from jsonb_array_elements(answers) x where jsonb_typeof(x) <> 'object') then raise exception '%', bad; end if;
  if exists (select from jsonb_array_elements(answers) x where jsonb_typeof(x -> 'name') is distinct from 'string' or jsonb_typeof(x -> 'number') is distinct from 'number' or coalesce(x ->> 'number', '') !~ '^[0-9]{1,10}$'
    or coalesce(jsonb_typeof(x -> 'is'), '') not in ('string', 'null') or jsonb_typeof(x -> 'others') <> 'array' or x ? 'others' and jsonb_typeof(x -> 'is') <> 'null') then raise exception '%', bad; end if;
  if exists (select from jsonb_array_elements(answers) x cross join lateral jsonb_array_elements(x -> 'others') o where jsonb_typeof(o) <> 'string') then raise exception '%', bad; end if;
  if (select count(*) > count(distinct (x ->> 'name', x ->> 'number')) from jsonb_array_elements(answers) x) then raise exception 'Say one thing of each author. Nothing was changed.'; end if;
  select string_agg(distinct n, ', ') into bad from (select x ->> 'is' as n from jsonb_array_elements(answers) x union all select o from jsonb_array_elements(answers) x cross join lateral jsonb_array_elements_text(x -> 'others') o) y
    where n is not null and not exists (select from pg_catalog.pg_roles r where r.rolname::text = n);
  if bad is not null then raise exception 'There is no account % here. Nothing was changed.', bad; end if;
  select string_agg(format('%s with the number %s', x ->> 'name', x ->> 'number'), ', ') into bad from jsonb_array_elements(answers) x
    where not exists (select from icd_governed.projects s cross join lateral icd_governed.authors(s.project_id, true) u where u.login = x ->> 'name' and u.id = (x ->> 'number')::bigint);
  if bad is not null then raise exception 'No project has this author of something that is not released yet: %. Nothing was changed.', bad; end if;
  select string_agg(format('%s for %s with the number %s', r.rolname, x ->> 'name', x ->> 'number'), ', ' order by r.rolname) into bad from jsonb_array_elements(answers) x
    join pg_catalog.pg_roles r on r.oid::bigint = (x ->> 'number')::bigint or r.rolname::text = x ->> 'name'
    where x ->> 'is' is null and not coalesce(x -> 'others' ? r.rolname::text, false);
  if bad is not null then raise exception 'An account here has the name or the number of an author who is said to have none: %. Name it in "is" when it is that person, or in "others" when it is somebody else. Nothing was changed.', bad; end if;
  for g in select s.project_id, w.name from icd_governed.projects s join icd_workbench.projects w on w.id = s.project_id order by s.project_id loop
    select json_agg(json_build_object('login', u.login, 'loginId', u.id, 'to', r.rolname, 'toId', r.oid::bigint, 'others',
        (select coalesce(json_agg(json_build_object('login', o.rolname, 'loginId', o.oid::bigint) order by o.rolname), '[]') from pg_catalog.pg_roles o where x -> 'others' ? o.rolname::text)) order by u.login, u.id) into who
      from jsonb_array_elements(answers) x join (select distinct a.login, a.id from icd_governed.authors(g.project_id, true) a) u on u.login = x ->> 'name' and u.id = (x ->> 'number')::bigint left join pg_catalog.pg_roles r on r.rolname::text = x ->> 'is';
    continue when who is null;
    project := g.name;
    select string_agg(r.rolname, ', ' order by r.rolname) into authors_before from (select distinct a.login, a.id from icd_governed.authors(g.project_id, true) a) x join pg_catalog.pg_roles r on r.oid::bigint = x.id and r.rolname::text = x.login;
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'confirmed', json_build_object('reason', reason, 'accounts', who));
    select string_agg(r.rolname, ', ' order by r.rolname) into authors_after from (select distinct a.login, a.id from icd_governed.authors(g.project_id, true) a) x join pg_catalog.pg_roles r on r.oid::bigint = x.id and r.rolname::text = x.login;
    return next;
  end loop;
end $$;

-- What the design in the working copy of each project adds up to, as far as wrote() saw the changes. The key is random, and nobody but the
-- functions here reads this table, so that nobody can choose an edit which leaves the sum as it is. Without a sum the edits are not accounted for.
create table icd_governed.tally (
  project_id bigint primary key references icd_governed.projects,
  key uuid not null default gen_random_uuid(),
  held numeric
);

-- One row as a number, half of its SHA-256. It is called for each row, so it names everything in full in place of a path of its own.
create function icd_governed.mark(key uuid, held_in text, record text, copy integer, place double precision, said text) returns numeric language sql immutable as $$
  select ('x' || pg_catalog.left(h, 16))::pg_catalog.bit(64)::pg_catalog.int8::pg_catalog.numeric * 18446744073709551616 + ('x' || pg_catalog.substr(h, 17, 16))::pg_catalog.bit(64)::pg_catalog.int8
  from (select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(key::text || '|' || held_in || '|' || copy::text || '|' || pg_catalog.encode(pg_catalog.float8send(place), 'hex') || '|' || pg_catalog.length(record)::text || '|' || record || '|' || said, 'UTF8')), 'hex') as h) x
$$;

-- What the working copy adds up to now, with the name of the project.
create function icd_governed.tallied(p bigint) returns numeric language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  known jsonb := icd_governed.shapes();
  its_key uuid := (select t.key from icd_governed.tally t where t.project_id = p);
  total numeric := (select icd_governed.mark(its_key, 'projects', x.name, 0, 0, '') from icd_workbench.projects x where x.id = p);
  one numeric;
  t record;
begin
  total := total + (select coalesce(sum(icd_governed.mark(its_key, 'project_parts', x.name, 0, 0, x.kind || ':' || coalesce(x.value::text, ''))), 0) from icd_workbench.project_parts x where x.project_id = p and known -> 'design' @> to_jsonb(x.name));
  for t in select k.value ->> 'table' as name from jsonb_each(known -> 'tables') k where known -> 'design' @> to_jsonb(k.key) and k.value ->> 'table' is not null loop
    execute format('select coalesce(sum(icd_governed.mark($1, %L, x.record, x.copy, x.position, x.data::text)), 0) from icd_workbench.%I x where x.project_id = $2', t.name, t.name) into one using its_key, p;
    total := total + one;
  end loop;
  return total;
end $$;

-- Whether the design in the working copy holds an edit that wrote() did not see, so that nobody is noted for it.
create function icd_governed.unnoted(p bigint) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (select from icd_governed.projects s where s.project_id = p) and not exists (select from icd_governed.tally t where t.project_id = p and t.held = icd_governed.tallied(p))
$$;

-- For the administrator: names the accounts that may have made such edits. They are authors of the next commit, as if they had been noted, and an event says so.
create function icd_governed.settle(p bigint, accounts text[], reason text) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  bad text;
begin
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  s := icd_governed.take(p);
  if s.project_id is null then raise exception 'There is no governed project with this number.'; end if;
  if not icd_governed.unnoted(p) then raise exception 'Somebody is noted for every edit in this project. There is nothing to settle, and nothing was changed.'; end if;
  if coalesce(cardinality(accounts), 0) = 0 or array_position(accounts, null) is not null or icd_governed.blank(reason) or length(reason) > 10000 then raise exception 'Name each account that may have made the edits, at least one, and give a reason of at most 10,000 characters. Nothing was changed.'; end if;
  select string_agg(x, ', ') into bad from unnest(accounts) x where not exists (select from pg_catalog.pg_roles a where a.rolname = x);
  if bad is not null then raise exception 'There is no account %. Nothing was changed.', bad; end if;
  bad := icd_governed.unreadable(p);
  if bad is not null then raise exception 'ICD Workbench could not read %. Mend or remove it first. Nothing was changed.', bad; end if;
  insert into icd_governed.contributors (project_id, login_id, login, first_after, last_after) select p, a.oid, a.rolname, s.events, s.events from pg_catalog.pg_roles a where a.rolname = any (accounts)
    on conflict (project_id, login_id, login) do update set last_after = excluded.last_after;
  insert into icd_governed.tally (project_id) values (p) on conflict (project_id) do nothing;
  update icd_governed.tally set held = icd_governed.tallied(p) where project_id = p;
  perform icd_governed.record(p, 'settled', (select json_build_object('reason', reason, 'commit', s.commit_no, 'accounts', json_agg(json_build_object('login', a.rolname, 'loginId', a.oid::bigint) order by a.rolname)) from pg_catalog.pg_roles a where a.rolname = any (accounts)));
end $$;

insert into icd_governed.tally (project_id) select project_id from icd_governed.projects;
update icd_governed.tally t set held = icd_governed.tallied(t.project_id) from icd_governed.projects s
  where s.project_id = t.project_id and (exists (select from icd_governed.contributors c where c.project_id = s.project_id) or icd_governed.checksum(icd_governed.working(s.project_id)) = s.checksum);

create or replace function icd_governed.wrote() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  touched bigint[] := '{}';
  p bigint;
  known jsonb := icd_governed.shapes();
  bad text;
  its_key uuid;
  more numeric := 0;
begin
  if tg_op <> 'INSERT' then touched := touched || (select coalesce(array_agg(distinct project_id), '{}') from changed); end if;
  if tg_op <> 'DELETE' then touched := touched || (select coalesce(array_agg(distinct project_id), '{}') from arrived); end if;
  if touched = '{}' then return null; end if;
  perform from icd_workbench.projects where id = any (touched) order by id for share;
  for p in select g.project_id from icd_governed.projects g where g.project_id = any (touched) order by g.project_id for share loop
    if tg_argv[0] = 'closed' then raise exception '% of % is not allowed: these records stay as they are.', tg_op, tg_table_name using errcode = '42501'; end if;
    if icd_governed.may(p, 'edit') is not true then raise exception 'This account may not edit this project.' using errcode = '42501'; end if;
    if tg_table_name = 'project_parts' then
      if tg_op <> 'INSERT' then select x.name into bad from changed x where x.project_id = p and known -> 'closed' @> to_jsonb(x.name) limit 1; end if;
      if tg_op <> 'DELETE' then select coalesce(bad, (select x.name from arrived x where x.project_id = p and known -> 'closed' @> to_jsonb(x.name) limit 1)) into bad; end if;
      if bad is not null then raise exception 'The part % of a project is not changed like this: it belongs to what is recorded.', bad using errcode = '42501'; end if;
      select k into bad from jsonb_array_elements_text(known -> 'needed') k where not exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = k) limit 1;
      if bad is not null then raise exception 'ICD Workbench could not open the project without its part %.', bad using errcode = '22023'; end if;
      if tg_op <> 'DELETE' then
        select x.name into bad from arrived x where x.project_id = p and not case x.kind when 'value' then known -> 'parts' -> x.name is null and icd_governed.sound(x.value) or icd_governed.readable(x.value, known -> 'parts' -> x.name)
          else x.kind is not distinct from known -> 'tables' -> x.name ->> 'form' end limit 1;
      end if;
    elsif tg_table_name = 'integration_records' then
      if tg_op <> 'DELETE' then
        select x.id into bad from arrived x where x.project_id = p and not case x.kind
        when 'format' then x.id = 'integration' and coalesce(x.data ->> 'format' ~ '^[1-9][0-9]{0,8}$' and json_typeof(x.data -> 'format') = 'number' and (x.data ->> 'format')::integer <= 3 and icd_governed.sound(x.data), false)
        when 'symbolList' then case when length(x.data::text) > 20000000 or x.data ->> 'id' is distinct from x.id or not icd_governed.readable(x.data, known -> 'integration' -> x.kind) then false
          else x.data::jsonb - '{id,file,read,symbols}'::text[] = '{}' and not exists (select from json_array_elements(x.data -> 'symbols') s where s::jsonb - '{name,type,access}'::text[] <> '{}') end
        else known -> 'integration' -> x.kind is null and icd_governed.sound(x.data) or x.data ->> 'id' is not distinct from x.id and icd_governed.readable(x.data, known -> 'integration' -> x.kind) end limit 1;
        if bad is null and exists (select from icd_workbench.integration_records l where l.project_id = p and l.kind = 'symbolList') and not exists (select from icd_workbench.integration_records f where f.project_id = p and f.kind = 'format' and case when f.kind = 'format' then (f.data ->> 'format')::integer end >= 3) then
          raise exception 'A list of names needs integration data in format 3.' using errcode = '22023';
        end if;
      end if;
      -- By itself: with an insert there is no table "changed" to ask.
      if bad is null and tg_op <> 'INSERT' then
        if exists (select from changed x where x.project_id = p and x.kind = 'format' and not exists (select from icd_workbench.integration_records f where f.project_id = p and f.kind = 'format' and f.id = x.id
          and (case when f.kind = 'format' then (f.data ->> 'format')::integer end >= case when x.kind = 'format' then (x.data ->> 'format')::integer end or case when x.kind = 'format' then (x.data ->> 'format')::integer end = 3 and not exists (select from icd_workbench.integration_records l where l.project_id = p and l.kind = 'symbolList')
            and (case when f.kind = 'format' then (f.data ->> 'format')::integer end = 2 or not exists (select from icd_workbench.integration_records b where b.project_id = p and b.kind = 'signalBinding' and coalesce(b.data -> 'frameId', b.data -> 'port', b.data -> 'unassigned', b.data -> 'discreteId') is not null))))) then
          raise exception 'The format of the integration data does not go back while something in it needs it.' using errcode = '22023';
        end if;
      end if;
    elsif tg_op = 'DELETE' then null;
    else
      select x.record into bad from arrived x cross join (select k.key, k.value ->> 'form' as form from jsonb_each(known -> 'tables') k where k.value ->> 'table' = tg_table_name) t where x.project_id = p
        and not icd_governed.readable(case t.form when 'map' then json_build_object(x.record, x.data) when 'revised' then json_build_array(json_build_object('id', x.data -> 'of', 'revisions', json_build_array(x.data -> 'revision'))) else json_build_array(x.data) end, known -> 'parts' -> t.key) limit 1;
      if bad is null and tg_table_name = 'devices' then
        bad := icd_governed.twice(p);
        if bad is not null then raise exception 'ICD Workbench could not open the project with the LRU % in it twice.', bad using errcode = '22023'; end if;
      end if;
    end if;
    if bad is not null then raise exception 'ICD Workbench could not read % in % as it is written here.', bad, tg_table_name using errcode = '22023'; end if;
    -- Renewed also when it is there, so that a commit with an older view does not take it away.
    if tg_argv[0] = 'author' then
      insert into icd_governed.contributors (project_id, login_id, login) select p, oid, rolname from pg_catalog.pg_roles where rolname = session_user
        on conflict (project_id, login_id, login) do update set login = excluded.login;
      update icd_governed.contributors c set first_after = coalesce(c.first_after, s.events), last_after = s.events from icd_governed.projects s where s.project_id = p and c.project_id = p and c.login = session_user and c.login_id = (select oid from pg_catalog.pg_roles where rolname = session_user);
      -- What the design in the working copy adds up to goes along with each change that is seen here, and with no other. See unnoted().
      select t.key into its_key from icd_governed.tally t where t.project_id = p;
      more := 0;
      if tg_table_name = 'project_parts' then
        if tg_op <> 'DELETE' then more := more + (select coalesce(sum(icd_governed.mark(its_key, 'project_parts', x.name, 0, 0, x.kind || ':' || coalesce(x.value::text, ''))), 0) from arrived x where x.project_id = p and known -> 'design' @> to_jsonb(x.name)); end if;
        if tg_op <> 'INSERT' then more := more - (select coalesce(sum(icd_governed.mark(its_key, 'project_parts', x.name, 0, 0, x.kind || ':' || coalesce(x.value::text, ''))), 0) from changed x where x.project_id = p and known -> 'design' @> to_jsonb(x.name)); end if;
      elsif exists (select from jsonb_each(known -> 'tables') k where known -> 'design' @> to_jsonb(k.key) and k.value ->> 'table' is not null and k.value ->> 'table' = tg_table_name) then
        if tg_op <> 'DELETE' then more := more + (select coalesce(sum(icd_governed.mark(its_key, tg_table_name, x.record, x.copy, x.position, x.data::text)), 0) from arrived x where x.project_id = p); end if;
        if tg_op <> 'INSERT' then more := more - (select coalesce(sum(icd_governed.mark(its_key, tg_table_name, x.record, x.copy, x.position, x.data::text)), 0) from changed x where x.project_id = p); end if;
      end if;
      if more <> 0 then update icd_governed.tally t set held = t.held + more where t.project_id = p; end if;
    end if;
  end loop;
  return null;
end $$;

create or replace function icd_governed.commit(p bigint, made_on integer, history_record json, content json) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  why text;
  now_sum text;
  was json;
  who json;
  noted json;
  shape jsonb := icd_governed.shapes() -> 'parts' -> 'history' -> 'list';
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'edit') then return icd_governed.refused_act(p, 'commit', 'This account may not edit.'); end if;
  begin
    s := icd_governed.enter(p);
    select value into was from icd_workbench.project_parts where project_id = p and name = 'committed';
    why := case
      when s.project_id is null or not icd_governed.may(p, 'edit') then 'This account may not edit.'
      when made_on is distinct from s.commit_no then 'Someone else committed first.'
      when icd_governed.unnoted(p) then 'The project holds edits that nobody is noted for. An administrator of the database settles that first. The page "Protection, rights and events" says how.'
      when length(content::text) > 200000000 then 'The design is larger than a governed project takes.'
      when length(history_record ->> 'message') > 100000 then 'The message of a commit can have at most 100,000 characters.'
      when greatest(length(history_record ->> 'id'), length(history_record ->> 'rev')) > 200 then 'The ID and the label of a commit can have at most 200 characters.'
      when history_record ->> 'rev' <> '' and not icd_governed.visible(history_record ->> 'rev') or history_record ->> 'id' <> '' and not icd_governed.visible(history_record ->> 'id') then 'The ID and the label of a commit cannot hold characters that cannot be seen.'
      when icd_governed.too_deep(content) or icd_governed.too_deep(history_record) then 'Something in the commit is nested deeper than the 64 levels that a governed project takes.'
      when length(history_record::text) > 5000000 + 6 * (length(content::text) + length(was::text)) then 'The commit says far more about its changes than the design holds.'
      when not icd_governed.is_design(content) then 'There is no design to commit.'
      when not icd_governed.readable(history_record, shape) or coalesce(history_record ->> 'id', '') = '' or json_typeof(history_record -> 'format') is distinct from 'number' or (history_record ->> 'format')::numeric <> 4 then 'The commit is not one that ICD Workbench can read. It needs an ID, a label, a message and the form 4.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    now_sum := icd_governed.checksum(content);
    why := case
      when history_record ->> 'design' is distinct from now_sum then 'The commit names another checksum than the design has.'
      -- Whether the list is right is not worked out here. The workbench does that, and warns.
      when history_record -> 'changes' is null or json_array_length(history_record -> 'changes') = 0 and now_sum <> s.checksum then 'The commit does not say what it changed.'
      when exists (select from icd_workbench.history h where h.project_id = p and h.record = history_record ->> 'id') then 'There is a commit with this ID.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    history_record := icd_governed.signed(history_record, 'author', 'date');
    insert into icd_workbench.history (project_id, record, position, data)
      select p, history_record ->> 'id', coalesce(min(position), 0) - 1, history_record from icd_workbench.history where project_id = p;
    perform icd_governed.put_part(p, 'committed', content);
    select json_agg(json_build_object('login', login, 'loginId', id) order by id) into who from (select login::text, login_id::bigint as id from icd_governed.contributors where project_id = p
      union select rolname::text, oid::bigint from pg_catalog.pg_roles where rolname = session_user) c;
    select json_agg(json_build_object('login', c.login, 'loginId', c.login_id::bigint, 'firstAfter', coalesce(c.first_after, 0), 'lastAfter', coalesce(c.last_after, 0)) order by c.login_id, c.login) into noted from icd_governed.contributors c where c.project_id = p;
    -- Whoever wrote something that this commit leaves out is an author of a later one. Nobody can add to them meanwhile: see wrote().
    if exists (select from icd_governed.contributors where project_id = p) and icd_governed.checksum(icd_governed.working(p)) = now_sum then
      delete from icd_governed.contributors where project_id = p;
    end if;
    update icd_governed.projects set commit_no = commit_no + 1, revision = history_record ->> 'rev', checksum = now_sum where project_id = p;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'commit', json_build_object('commit', s.commit_no + 1, 'id', history_record ->> 'id',
      'revision', history_record ->> 'rev', 'before', s.checksum, 'after', now_sum, 'authors', who, 'noted', noted, 'seal', icd_governed.sum_of(history_record::text))));
  exception when sqlstate 'ICD01' then return icd_governed.refused_act(p, 'commit', sqlerrm);
  end;
end $$;

-- All that the protection rests on, as one sum: the tables, triggers, rules, policies and functions, and who may call them.
create or replace function icd_governed.shape() returns text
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
    -- Rights to a whole table of the protection.
    union all select format('right %s to %s of %s', a.privilege_type, c.oid::regclass, case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a
      where (c.relnamespace = 'icd_governed'::regnamespace or c.relnamespace = 'icd_workbench'::regnamespace and c.relname = 'meta') and c.relkind = 'r' and a.grantee <> c.relowner and a.privilege_type <> 'SELECT'
    -- And any right to the one that nobody reads.
    union all select format('right %s to %s of %s', a.privilege_type, x.what, case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end) from (select relacl as acl, 'tally' as what, relowner from pg_catalog.pg_class where oid = 'icd_governed.tally'::regclass
      union all select k.attacl, 'tally.' || k.attname, c.relowner from pg_catalog.pg_attribute k join pg_catalog.pg_class c on c.oid = k.attrelid where c.oid = 'icd_governed.tally'::regclass) x cross join lateral aclexplode(x.acl) a where a.grantee <> x.relowner and a.privilege_type = 'SELECT'
    union all select format('function %s %s %s', pg_get_functiondef(f.oid), pg_get_userbyid(f.proowner),
      (select string_agg(case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end || a.is_grantable, ',' order by case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end collate "C") from aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a))
      from pg_catalog.pg_proc f where f.pronamespace in (select oid from spaces) and f.prokind = 'f')
  select icd_governed.sum_of(string_agg(x, chr(10) order by x collate "C")) from parts
$$;

-- What in the setup would let someone past the rules, in one project, with what to do about it. For the administrator, who has no right in
-- a project: users ask problems(). Approvals and releases are refused while there is anything. Reading and editing go on.
create function icd_governed.faults(p bigint) returns setof text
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
    union all select 'The role icd_owner has rights that it must not have. An administrator of the database takes them away: icd_owner is no superuser, and does not pass row security, make accounts or replicate.'
      from pg_catalog.pg_roles where rolname = 'icd_owner' and (rolsuper or rolbypassrls or rolcreaterole or rolreplication)
    union all select distinct format('%s may write to %s, which is for the protection alone%s. An administrator of the database takes that right away.', case when a.grantee = 0 then 'Everybody' else pg_get_userbyid(a.grantee)::text end, c.oid::regclass, case when a.grantor = c.relowner then '' else ', granted by ' || pg_get_userbyid(a.grantor) end) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a
      where (c.relnamespace = 'icd_governed'::regnamespace or c.relnamespace = 'icd_workbench'::regnamespace and c.relname = 'meta') and c.relkind = 'r' and a.grantee <> c.relowner and a.privilege_type <> 'SELECT'
    union all select format('Trigger %s of %s is switched off in ordinary sessions.', t.tgname, c.relname) from pg_catalog.pg_trigger t join mine c on c.oid = t.tgrelid where not t.tgisinternal and t.tgenabled = 'R'
    union all select 'The triggers do not run in this session, as session_replication_role is replica. An administrator of the database sets it back to origin.' where current_setting('session_replication_role') = 'replica'
    -- The functions here rest on what the server itself calls by these names.
    union all select 'An account other than that of the server can add to the schema pg_catalog. An administrator of the database takes that right away.' where exists (
      select from pg_catalog.pg_namespace n cross join lateral aclexplode(n.nspacl) a where n.nspname = 'pg_catalog' and a.grantee <> n.nspowner and a.privilege_type = 'CREATE')
    union all select distinct format('Something in the schema pg_catalog belongs to %s, who is no superuser. An administrator of the database looks at it, and removes it or takes it over.', r.rolname)
      from (select nspowner from pg_catalog.pg_namespace where nspname = 'pg_catalog'
        union select proowner from pg_catalog.pg_proc where pronamespace = 'pg_catalog'::regnamespace
        union select oprowner from pg_catalog.pg_operator where oprnamespace = 'pg_catalog'::regnamespace
        union select typowner from pg_catalog.pg_type where typnamespace = 'pg_catalog'::regnamespace
        union select relowner from pg_catalog.pg_class where relnamespace = 'pg_catalog'::regnamespace
        union select collowner from pg_catalog.pg_collation where collnamespace = 'pg_catalog'::regnamespace
        union select conowner from pg_catalog.pg_conversion where connamespace = 'pg_catalog'::regnamespace
        union select opcowner from pg_catalog.pg_opclass where opcnamespace = 'pg_catalog'::regnamespace
        union select opfowner from pg_catalog.pg_opfamily where opfnamespace = 'pg_catalog'::regnamespace
        union select cfgowner from pg_catalog.pg_ts_config where cfgnamespace = 'pg_catalog'::regnamespace
        union select dictowner from pg_catalog.pg_ts_dict where dictnamespace = 'pg_catalog'::regnamespace) o (owner)
      join pg_catalog.pg_roles r on r.oid = o.owner where not r.rolsuper
    union all select format('%s has a right here and is above the rules: %s. An administrator of the database takes that away, or gives this person a second account for work in the project.', x.login, x.why)
      from (select r.login, icd_governed.above_by(r.login_id) as why from icd_governed.rights r where r.project_id = p group by r.login, r.login_id) x where x.why is not null
    union all select format('The working copy holds edits that nobody is noted for, made while the protection did not run or before it looked for them. Commits wait as well. An administrator of the database finds out who may have made them, and names those accounts: select icd_governed.settle(%s, array[''...''], ''why'');', p)
      -- It reads the tables as icd_owner. One that belongs to somebody else is named above.
      where case when exists (select from mine where relkind = 'r' and pg_get_userbyid(relowner) <> 'icd_owner') then false else icd_governed.unnoted(p) end
    union all select 'The number of the form of this project was set back, so that older versions could open it. An administrator of the database adds 1000 to it.' from icd_workbench.projects x join icd_governed.projects g on g.project_id = x.id where x.id = p and x.format < 1000
    union all select format('It is not known who %s with the number %s is here, an author of what is not released yet. %s, and %s. An administrator of the database says whose account it is: select * from icd_governed.confirm(%L, ''why''); Find out first who it was.',
        x.login, x.id, case when n.oid is null then format('Nobody here has the name %s', x.login) else format('The name %s has the number %s here', n.rolname, n.oid) end, case when i.oid is null then format('nobody the number %s', x.id) else format('the number %s belongs to %s', i.oid, i.rolname) end,
        json_build_array(json_build_object('name', x.login, 'number', x.id, 'is', '...')))
      from icd_governed.projects s cross join lateral icd_governed.strangers(p, false) x left join pg_catalog.pg_roles n on n.rolname::text = x.login left join pg_catalog.pg_roles i on i.oid::bigint = x.id where s.project_id = p and not s.self_approval
    union all select distinct format('The account %s is not the one the right was given to.', r.login) from icd_governed.rights r
      where r.project_id = p and not exists (select from pg_catalog.pg_roles a where a.rolname = r.login and a.oid = r.login_id))
  select x from found
$$;

create or replace function icd_governed.problems(p bigint) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select x from icd_governed.faults(p) x where icd_governed.may(p, 'read')
$$;

create or replace function icd_governed.govern(p bigint, manager name, roles text[], allow_self boolean, reason text) returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  content json;
  a pg_catalog.pg_roles;
  bad text;
begin
  -- With an older view of the data than the lock gives, somebody's last change would be missing in what is sealed.
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  perform from icd_workbench.projects where id = p for update;
  if not found then raise exception 'There is no such project.'; end if;
  if p > coalesce(pg_sequence_last_value(pg_get_serial_sequence('icd_workbench.projects', 'id')::regclass), 0) then raise exception 'The number of this project does not come from the server. Make a copy with "ICD Workbench: Copy Project", and govern that one. Nothing was changed.'; end if;
  select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
  if not icd_governed.is_design(content) or not exists (select from icd_workbench.projects where id = p and format in (4, 5, 6))
    or not exists (select from icd_workbench.project_parts where project_id = p and name = 'oldNames')
    or exists (select from jsonb_array_elements_text(icd_governed.shapes() -> 'needed') k where not exists (select from icd_workbench.project_parts where project_id = p and name = k)) then
    raise exception 'This project is of an older form, or was not stored by this version. Open it in ICD Workbench and save it first.';
  end if;
  -- Of a record that cannot be read nobody could open the project, and nobody could take it out any more.
  bad := icd_governed.unreadable(p);
  if bad is not null then raise exception 'ICD Workbench could not read %. Mend or remove it first. Nothing was changed.', bad; end if;
  if not icd_governed.are_roles(roles) or allow_self is null or icd_governed.blank(reason) then raise exception 'Name at least one approval, say whether people may approve their own work, and give a reason.'; end if;
  select * into a from pg_catalog.pg_roles r where r.rolname = manager;
  if a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid) then raise exception 'The account % cannot be the project manager: it does not exist, cannot sign in, or is above the rules%.', manager, coalesce(': ' || icd_governed.above_by(a.oid), ''); end if;
  -- The parts that say where the records are. One that is not there yet would leave the records unread.
  insert into icd_workbench.project_parts (project_id, name, kind) select p, x, 'list' from unnest('{history,baselines,dispositions,approvalRecords}'::text[]) x on conflict (project_id, name) do nothing;
  if exists (select from icd_workbench.project_parts where project_id = p and name in ('history', 'baselines', 'dispositions', 'approvalRecords') and kind <> 'list') then raise exception 'The records of this project are not stored as lists. It cannot be governed.'; end if;
  -- Before it is governed: from then on these are closed, to an administrator as well.
  perform icd_governed.put_part(p, 'approvals', to_json(roles));
  perform icd_governed.put_part(p, 'missingApprovals', '"block"');
  -- A version of the workbench that does not know governed projects leaves one with this number alone.
  update icd_workbench.projects set format = format + 1000 where id = p;
  insert into icd_governed.projects (project_id, events, revision, checksum, required, self_approval)
    values (p, 1, coalesce((select data ->> 'rev' from icd_workbench.history where project_id = p order by position limit 1), 'r0'), icd_governed.checksum(content), roles, allow_self);
  insert into icd_governed.rights values (p, manager, a.oid, 'manage', '');
  perform icd_governed.record(p, 'governed', (select row_to_json(x) from (select reason, manager, 1 as commit, 1 as policy, roles as required, allow_self as "selfApproval",
    (select checksum from icd_governed.projects where project_id = p) as after, false as verified,
    (select coalesce(json_agg(json_build_object('in', o.t, 'record', o.record, 'copy', o.copy, 'seal', icd_governed.sum_of(o.data::text)) order by o.t, o.record, o.copy), '[]') from (
      select 'history' as t, record, copy, data from icd_workbench.history where project_id = p
      union all select 'baselines', record, copy, data from icd_workbench.baselines where project_id = p
      union all select 'approval_records', record, copy, data from icd_workbench.approval_records where project_id = p
      union all select 'dispositions', record, copy, data from icd_workbench.dispositions where project_id = p) o) as earlier) x));
  insert into icd_governed.tally (project_id) values (p);
  update icd_governed.tally set held = icd_governed.tallied(p) where project_id = p;
end $$;

-- Sets up owners, row security, triggers and rights on the tables that are there. It has to run again when a new form of them
-- brings more: the workbench does that in the same transaction. Each governed project then gets an event.
create or replace function icd_governed.protect() returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  t record;
  g record;
  editable text;
  what text;
  closed text := (select string_agg(quote_literal(k), ', ') from jsonb_array_elements_text(icd_governed.shapes() -> 'closed') k);
begin
  -- A trigger or a rule of somebody else would run with the rights of icd_owner. Whoever made it has to take it away first.
  for t in select c.oid::regclass as name, x.what from pg_catalog.pg_class c join (
      select tgrelid as rel, 'trigger ' || tgname as what from pg_catalog.pg_trigger r join pg_catalog.pg_proc f on f.oid = r.tgfoid where not r.tgisinternal and f.pronamespace <> 'icd_governed'::regnamespace
      union all select ev_class, 'rule ' || rulename from pg_catalog.pg_rewrite w join pg_catalog.pg_class k on k.oid = w.ev_class where k.relkind in ('r', 'p')) x on x.rel = c.oid
    where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    raise exception 'Table % has a % that is not part of ICD Workbench. Remove it first. Nothing was changed.', t.name, t.what;
  end loop;

  -- Owners. The schemas first, as an owner of a table needs the right to add to its schema.
  for t in select nspname as name from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed') and pg_get_userbyid(nspowner) <> 'icd_owner' loop
    execute format('alter schema %I owner to icd_owner', t.name);
  end loop;
  for t in select c.oid::regclass as name, c.relkind from pg_catalog.pg_class c where c.relkind in ('r', 'v') and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and pg_get_userbyid(c.relowner) <> 'icd_owner' loop
    execute format('alter %s %s owner to icd_owner', case t.relkind when 'v' then 'view' else 'table' end, t.name);
  end loop;
  for t in select f.oid::regprocedure as name from pg_catalog.pg_proc f where f.pronamespace = 'icd_governed'::regnamespace and pg_get_userbyid(f.proowner) <> 'icd_owner' loop
    execute format('alter function %s owner to icd_owner', t.name);
  end loop;

  for t in select c.oid, c.relname as name, c.relnamespace::regnamespace as s from pg_catalog.pg_class c where c.relkind = 'r' and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    execute format('alter table %s.%I enable row level security, no force row level security', t.s, t.name);
    for g in select polname as name from pg_catalog.pg_policy where polrelid = t.oid loop execute format('drop policy %I on %s.%I', g.name, t.s, t.name); end loop;
    if t.name = 'meta' then
      execute format('create policy seen on %s.%I for select using (true)', t.s, t.name);
      continue;
    end if;
    execute format('create policy seen on %s.%I for select using (not %I <@ (select icd_governed.shut(''read'')))', t.s, t.name, case when t.s::text = 'icd_workbench' and t.name = 'projects' then 'id' else 'project_id' end);
    continue when t.s::text = 'icd_governed' or t.name = 'meta';
    editable := case
      when t.name = 'projects' then 'not id <@ (select icd_governed.shut(''edit''))'
      when t.name in ('history', 'baselines', 'approval_records', 'dispositions') then 'not project_id <@ (select icd_governed.shut(''none''))'
      -- A part says in which form a collection is held, so whoever writes the row "baselines" decides what is read as the releases.
      when t.name = 'project_parts' then 'not project_id <@ (select icd_governed.shut(''none'')) or not project_id <@ (select icd_governed.shut(''edit''))
        and name not in (' || closed || ')'
      else 'not project_id <@ (select icd_governed.shut(''edit''))' end;
    execute format('create policy added on icd_workbench.%I for insert with check (%s)', t.name, editable);
    execute format('create policy changed on icd_workbench.%I for update using (%s) with check (%s)', t.name, editable, editable);
    execute format('create policy removed on icd_workbench.%I for delete using (%s)', t.name, case when t.name = 'projects' then 'not id <@ (select icd_governed.shut(''none''))' else editable end);
    execute format('create or replace trigger keep_all before truncate on icd_workbench.%I for each statement execute function icd_governed.keep()', t.name);
    if t.name = 'projects' then
      create or replace trigger saved before update on icd_workbench.projects for each row execute function icd_governed.saved();
      continue;
    elsif t.name in ('history', 'baselines', 'approval_records') then
      execute format('create or replace trigger keep before update or delete on icd_workbench.%I for each row execute function icd_governed.keep()', t.name);
    end if;
    -- Marks go along with other changes, and targets, bindings and configurations are in no commit: whoever writes those is not an author of the design.
    what := case when t.name in ('history', 'baselines', 'approval_records', 'dispositions') then 'closed' when t.name in ('last_changed', 'integration_records') then 'edit' else 'author' end;
    execute format('create or replace trigger wrote_new after insert on icd_workbench.%I referencing new table as arrived for each statement when (current_user <> ''icd_owner'') execute function icd_governed.wrote(%L)', t.name, what);
    execute format('create or replace trigger wrote_change after update on icd_workbench.%I referencing old table as changed new table as arrived for each statement when (current_user <> ''icd_owner'') execute function icd_governed.wrote(%L)', t.name, what);
    execute format('create or replace trigger wrote_gone after delete on icd_workbench.%I referencing old table as changed for each statement when (current_user <> ''icd_owner'') execute function icd_governed.wrote(%L)', t.name, what);
  end loop;
  create or replace trigger keep before update or delete on icd_governed.events for each row execute function icd_governed.keep();
  create or replace trigger keep_all before truncate on icd_governed.events for each statement execute function icd_governed.keep();
  create or replace trigger keep before update or delete on icd_governed.refused for each row execute function icd_governed.keep();
  create or replace trigger keep_all before truncate on icd_governed.refused for each statement execute function icd_governed.keep();
  -- Without this a view reads as its owner, whom row security does not hold.
  for t in select c.relname as name from pg_catalog.pg_class c where c.relkind = 'v' and c.relnamespace = 'icd_workbench'::regnamespace loop
    execute format('create or replace view icd_workbench.%I as %s', t.name, pg_get_viewdef(format('icd_workbench.%I', t.name)::regclass));
    execute format('alter view icd_workbench.%I set (security_invoker = true)', t.name);
  end loop;

  -- Rights that were given before stay, but for those that lead past the rules: emptying a table, triggers, and more tables.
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
  for t in select distinct case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end as whom from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a where c.oid = 'icd_governed.tally'::regclass and a.grantee <> c.relowner loop
    execute format('revoke all on icd_governed.tally from %s cascade', t.whom);
  end loop;
  grant insert, update, delete on all tables in schema icd_workbench to icd_members;
  revoke insert, update, delete on icd_workbench.meta from icd_members;
  -- To everybody, as row security and the workbench ask for it in every project.
  grant usage on schema icd_governed to public;
  grant select on icd_governed.meta to public;
  grant execute on function icd_governed.shut(text), icd_governed.standing(text) to public;
  grant execute on function icd_governed.may(bigint, text, text), icd_governed.counting(bigint), icd_governed.problems(bigint), icd_governed.verify(bigint, bigint, text),
    icd_governed.commit(bigint, integer, json, json), icd_governed.approve(bigint, integer, text, integer, integer, text), icd_governed.revoke_approval(bigint, bigint, text),
    icd_governed.release(bigint, integer, text, integer, text, json, text, text), icd_governed.decide(bigint, text, json, text),
    icd_governed.set_policy(bigint, text[], boolean, text), icd_governed.set_right(bigint, name, text, text, boolean, text) to icd_readers;

  update icd_governed.meta set shape = icd_governed.shape();
  for g in select project_id from icd_governed.projects order by project_id loop
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'protected', (select json_build_object('tables', m.format, 'protection', n.format, 'shape', n.shape) from icd_workbench.meta m, icd_governed.meta n));
  end loop;
end $$;

update icd_governed.meta set format = 3;
select icd_governed.protect();
