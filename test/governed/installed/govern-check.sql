set client_encoding = 'UTF8';
-- Makes the project "air" governed, with the account "mia" as project manager.
-- Made by ICD Workbench. Read it, back up the database, ask everybody to save, and then run it as an administrator of the database.
-- It is one transaction. It looks first, and when anything is not as it has to be it stops with the reason and changes nothing.
--   1. It looks for the tables, the account of the project manager, and who could have changed what it is about to use. It asks the
--      server only, and runs nothing that somebody else left in the database.
--   2. It puts the protection into the database, where it is not there yet. That changes no record. Accounts that own the
--      tables of ICD Workbench lose them, and go on working as members of icd_members.
--   3. It looks through every record of the project, seals the earlier ones as they are, and governs the project.
--      Earlier approvals stay to the letter, are marked as not verified and never count.
-- A governed project is not made an ordinary one again. The way back is a copy, made with "ICD Workbench: Copy Project".
-- THIS ONE ONLY TRIES IT: at the end it takes everything back.

begin isolation level read committed;
set local search_path = pg_catalog, pg_temp;
set local row_security = off;
select set_config('icd_move.project', 'air', true) as project, set_config('icd_move.manager', 'mia', true) as manager;

-- 1 ------------------------------------------------------------------------------------------------
do $icd_look$
declare
  bad text;
  who pg_catalog.pg_roles;
begin
  if to_regclass('icd_workbench.projects') is null then raise exception 'This database has no tables for ICD Workbench. Is it the right one? Nothing was changed.'; end if;
  select * into who from pg_catalog.pg_roles where rolname = current_setting('icd_move.manager');
  if who.oid is null or not who.rolcanlogin then raise exception 'There is no account "%" that can sign in. Make it first. Nothing was changed.', current_setting('icd_move.manager'); end if;
  if to_regnamespace('icd_governed') is not null then
  select string_agg(r.rolname, ', ' order by r.rolname) into bad from pg_catalog.pg_roles r
    where not r.rolsuper and r.rolname not in ('icd_owner', current_user) and to_regrole('icd_owner') is not null and pg_has_role(r.oid, to_regrole('icd_owner')::oid, 'member');
  if bad is not null then raise exception 'These accounts belong to icd_owner, and so could have changed all that the protection rests on: %. If that is another administrator, run this with that account. If not, the role was made or given by somebody who must not, and nothing that belongs to it can be trusted. Nothing was changed.', bad; end if;
  select format('%s belongs to %s', x.name, pg_get_userbyid(x.owner)) into bad from (
      select 'the schema ' || nspname as name, nspowner as owner from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed')
      union all select c.oid::regclass::text, c.relowner from pg_catalog.pg_class c where c.relnamespace in (to_regnamespace('icd_workbench'), to_regnamespace('icd_governed'))
      union all select f.oid::regprocedure::text, f.proowner from pg_catalog.pg_proc f where f.pronamespace in (to_regnamespace('icd_workbench'), to_regnamespace('icd_governed'))) x
    where pg_get_userbyid(x.owner) <> 'icd_owner' order by x.name not like 'the schema %', x.name limit 1;
  if bad is not null then raise exception 'There is a schema icd_governed, but % instead of icd_owner. So this is not the protection as ICD Workbench makes it. Nothing in it was run. Find out who made it. Nothing was changed.', bad; end if;
  end if;
end $icd_look$;

-- 2 ------------------------------------------------------------------------------------------------
do $icd_put$
begin
  if to_regnamespace('icd_governed') is null then execute $icd_protection$
<<< form-1.sql >>>
<<< form-2.sql >>>
<<< form-3.sql >>>
<<< form-4.sql >>>
<<< form-5.sql >>>
$icd_protection$;
  end if;
end $icd_put$;
do $icd_look$
declare
  held integer;
begin
  if (select format from icd_governed.meta) is null then raise exception 'The protection in this database does not say which form it has. Look at what was changed. Nothing was changed.'; end if;
  if (select format from icd_governed.meta) < 5 then raise exception 'The protection in this database is of an older form. Bring it up to date first, with the script of: icd-workbench govern update. Nothing was changed.'; end if;
  if (select format from icd_governed.meta) <> 5 then raise exception 'The protection in this database is of another form than this script knows. Use the version of ICD Workbench that fits it. Nothing was changed.'; end if;
  if (select shape from icd_governed.meta) is distinct from icd_governed.shape() then raise exception 'The protection in this database is not as it was set up. Look at what was changed, and then run: select icd_governed.protect(); Nothing was changed.'; end if;
  select format into held from icd_workbench.projects where name = current_setting('icd_move.project');
  if held is null then raise exception 'There is no project "%" in this database, or this account may not see it. Nothing was changed.', current_setting('icd_move.project'); end if;
  if held >= 1000 then raise exception 'The project "%" is governed already. Nothing was changed.', current_setting('icd_move.project'); end if;
end $icd_look$;

-- 3 ------------------------------------------------------------------------------------------------
select icd_governed.govern((select id from icd_workbench.projects where name = 'air'), 'mia', array['Systems', E'Pilot''s \\ view']::text[], true, 'As agreed');
-- The project manager has to be able to read, and to call the functions. An editor also needs icd_members, which this does not give.
do $icd_give$
begin
  if not pg_has_role(current_setting('icd_move.manager'), 'icd_readers', 'member') then execute format('grant icd_readers to %I', current_setting('icd_move.manager')); end if;
end $icd_give$;

select p.name as project, r.login as project_manager, g.required as approvals, g.self_approval as own_work_may_be_approved,
  (select count(*) from icd_workbench.history where project_id = p.id) as earlier_commits, (select count(*) from icd_workbench.baselines where project_id = p.id) as earlier_releases,
  (select count(*) from icd_workbench.approval_records where project_id = p.id) as earlier_approvals_that_do_not_count
from icd_workbench.projects p join icd_governed.projects g on g.project_id = p.id join icd_governed.rights r on r.project_id = p.id
where p.name = 'air';

-- Only tried.
rollback;
