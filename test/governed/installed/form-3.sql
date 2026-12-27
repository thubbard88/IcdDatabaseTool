do $$
declare
  t record;
begin
  if (select format from icd_governed.meta) is distinct from 2 then raise exception 'This step is for form 2 of the protection, and this database has another. Nothing was changed.'; end if;
  -- They rest on the function that is made anew below. protect() makes them again, before this transaction ends.
  for t in select l.polname as name, l.polrelid::regclass as rel from pg_catalog.pg_policy l join pg_catalog.pg_class c on c.oid = l.polrelid where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    execute format('drop policy %I on %s', t.name, t.rel);
  end loop;
end $$;
drop function icd_governed.shut(text);

-- The numbers of projects that are closed to this login, up to the highest of a governed one: all but those of projects that are not
-- governed, and of governed ones in which the login has the right. 'none' closes every governed project. A number of a project that was
-- removed, or never came to be, is among them as well, so that nobody learns from it which governed projects there are.
create function icd_governed.shut(wanted text) returns int8multirange
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce((select int8multirange(int8range(null, max(g.project_id), '[]')) - coalesce((select range_agg(int8range(w.id, w.id, '[]')) from icd_workbench.projects w
      where w.id <= (select max(project_id) from icd_governed.projects) and (not exists (select from icd_governed.projects x where x.project_id = w.id) or wanted <> 'none' and icd_governed.may(w.id, wanted))), '{}')
    from icd_governed.projects g having count(*) > 0), '{}')
$$;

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
    union all select t.oid, 4, format('may set %s%s%s', p.parname, case when a.privilege_type = 'SET' then '' else ' for the whole server' end, case when a.grantee = 0 then ', as everybody may' else '' end)
      from taken t cross join pg_catalog.pg_parameter_acl p cross join lateral aclexplode(p.paracl) a where a.grantee in (t.oid, 0) and (a.privilege_type <> 'SET' or p.parname in ('session_replication_role', 'session_preload_libraries', 'dynamic_library_path', 'allow_system_table_mods'))
    union all select who, 5, 'works with session_replication_role = replica, which switches the triggers off' from pg_catalog.pg_db_role_setting s cross join lateral unnest(s.setconfig) c
      where s.setrole in (who, 0) and (s.setdatabase = 0 or s.setdatabase = (select d.oid from pg_catalog.pg_database d where d.datname = current_database())) and lower(c) = 'session_replication_role=replica'
    -- As they were given, so that the role is named that holds the right, and not one that inherits it.
    union all select t.oid, 6, format('may write to %s%s', c.oid::regclass, case when a.grantee = 0 then ', as everybody may' else '' end) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a join taken t on a.grantee in (t.oid, 0)
      where c.relnamespace = 'icd_governed'::regnamespace and c.relkind = 'r' and a.privilege_type <> 'SELECT'
    union all select t.oid, 7, format('may read %s, where the server keeps passwords or values of every table%s', c.relname, case when a.grantee = 0 then ', as everybody may' else '' end)
      from (select relname, relacl as acl, relnamespace from pg_catalog.pg_class union all select k.relname, b.attacl, k.relnamespace from pg_catalog.pg_attribute b join pg_catalog.pg_class k on k.oid = b.attrelid) c cross join lateral aclexplode(c.acl) a join taken t on a.grantee in (t.oid, 0)
      where c.relnamespace = 'pg_catalog'::regnamespace and c.relname in ('pg_authid', 'pg_shadow', 'pg_statistic', 'pg_statistic_ext_data') and a.privilege_type = 'SELECT'
    union all select t.oid, 8, format('may call %s, which reaches files on the server%s', f.proname, case when a.grantee = 0 then ', as everybody may' else '' end)
      from pg_catalog.pg_proc f cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a join taken t on a.grantee in (t.oid, 0)
      where f.pronamespace = 'pg_catalog'::regnamespace and f.proname in ('lo_export', 'lo_import', 'pg_read_binary_file', 'pg_read_file'))
  select case when f.role = who then 'it ' else format('it can take on the role %s, which ', r.rolname) end || f.what
    from found f join pg_catalog.pg_roles r on r.oid = f.role order by f.place, f.role <> who, r.rolname, f.what limit 1
$$;

create or replace function icd_governed.above(who oid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select icd_governed.above_by(who) is not null
$$;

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
    union all select format('function %s %s %s', pg_get_functiondef(f.oid), pg_get_userbyid(f.proowner),
      (select string_agg(case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end || a.is_grantable, ',' order by case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee)::text end collate "C") from aclexplode(f.proacl) a))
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
    union all select distinct format('%s may write to %s, which is for the protection alone. An administrator of the database takes that right away.', case when a.grantee = 0 then 'Everybody' else pg_get_userbyid(a.grantee)::text end, c.oid::regclass) from pg_catalog.pg_class c cross join lateral aclexplode(c.relacl) a
      where (c.relnamespace = 'icd_governed'::regnamespace or c.relnamespace = 'icd_workbench'::regnamespace and c.relname = 'meta') and c.relkind = 'r' and a.grantee <> c.relowner and a.privilege_type <> 'SELECT'
    union all select format('Trigger %s of %s is switched off in ordinary sessions.', t.tgname, c.relname) from pg_catalog.pg_trigger t join mine c on c.oid = t.tgrelid where not t.tgisinternal and t.tgenabled = 'R'
    union all select 'The triggers do not run in this session, as session_replication_role is replica. An administrator of the database sets it back to origin.' where current_setting('session_replication_role') = 'replica'
    -- The functions here rest on what the server itself calls by these names.
    union all select 'An account other than that of the server can add to the schema pg_catalog. An administrator of the database takes that right away.' where exists (
      select from pg_catalog.pg_namespace n cross join lateral aclexplode(n.nspacl) a where n.nspname = 'pg_catalog' and a.grantee <> n.nspowner and a.privilege_type = 'CREATE')
    union all select distinct format('Something in the schema pg_catalog belongs to %s, who is no superuser. An administrator of the database looks at it, and removes it or takes it over.', r.rolname)
      from (select nspowner from pg_catalog.pg_namespace where nspname = 'pg_catalog' union select proowner from pg_catalog.pg_proc where pronamespace = 'pg_catalog'::regnamespace
        union select oprowner from pg_catalog.pg_operator where oprnamespace = 'pg_catalog'::regnamespace union select typowner from pg_catalog.pg_type where typnamespace = 'pg_catalog'::regnamespace) o (owner)
      join pg_catalog.pg_roles r on r.oid = o.owner where not r.rolsuper
    union all select format('%s has a right here and is above the rules: %s. An administrator of the database takes that away, or gives this person a second account for work in the project.', x.login, x.why)
      from (select r.login, icd_governed.above_by(r.login_id) as why from icd_governed.rights r where r.project_id = p group by r.login, r.login_id) x where x.why is not null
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
