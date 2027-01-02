set client_encoding = 'UTF8';
-- Brings the protection of governed projects in this database to form 5.
-- Form 2 takes flight software variables of discretes, and lists of names of software endpoints. Form 3 looks at more of what an account can
-- have before something is approved or released: also at roles that it may take on, at rights to settings, and at rights to the tables of the
-- protection. It also has a commit wait while the working copy holds edits that nobody is noted for. Form 4 can hold
-- a project to a release policy, and take the report of an account that only checks. A project without a policy goes on as before.
-- What each project says that it needs is then made from what is in it. Form 5 takes software as blocks. A project without blocks goes on as before.
-- The forms that are missing are put in one after the other.
-- Made by ICD Workbench. Read it, back up the database, ask everybody to save, and then run it as an administrator of the database.
-- It is one transaction. It looks first, and when anything is not as it has to be it stops with the reason and changes nothing.
-- It changes no record, rule, approval or right in a project. Each governed project gets an event for each form that is put in. A right to
-- write the tables of the protection, which nobody but icd_owner should have, is taken away.
-- At the end it lists what approvals and releases in each project wait for, as an account that the rules of this form do not allow. That
-- takes no approval away: those that count go on counting. Nothing new is approved or released there until it is mended.
-- Where the working copy of a project is not what was last committed, and nobody is noted as the author, that is listed too, with the call
-- of icd_governed.settle() that says whose it may be. Until then commits wait there as well.
-- Where a governed project has a number that did not come from the server, the numbers of new projects go on after it.
-- It waits for saves that are under way, and while it runs, which takes a moment, reading and saving wait for it.
-- Afterwards versions of ICD Workbench that know only the form before no longer open the governed projects of this database. So it looks
-- whether the version of now can read each of them, and stops where it cannot: then nothing was changed, and the versions in use go on.
-- THIS ONE ONLY TRIES IT: at the end it takes everything back.

begin isolation level read committed;
set local search_path = pg_catalog, pg_temp;
set local row_security = off;

do $icd_look$
declare
  bad text;
begin
  if to_regnamespace('icd_governed') is null then raise exception 'This database has no protection, so there is nothing to bring up to date. Nothing was changed.'; end if;
  select string_agg(r.rolname, ', ' order by r.rolname) into bad from pg_catalog.pg_roles r
    where not r.rolsuper and r.rolname not in ('icd_owner', current_user) and to_regrole('icd_owner') is not null and pg_has_role(r.oid, to_regrole('icd_owner')::oid, 'member');
  if bad is not null then raise exception 'These accounts belong to icd_owner, and so could have changed all that the protection rests on: %. If that is another administrator, run this with that account. If not, the role was made or given by somebody who must not, and nothing that belongs to it can be trusted. Nothing was changed.', bad; end if;
  select format('%s belongs to %s', x.name, pg_get_userbyid(x.owner)) into bad from (
      select 'the schema ' || nspname as name, nspowner as owner from pg_catalog.pg_namespace where nspname in ('icd_workbench', 'icd_governed')
      union all select c.oid::regclass::text, c.relowner from pg_catalog.pg_class c where c.relnamespace in (to_regnamespace('icd_workbench'), to_regnamespace('icd_governed'))
      union all select f.oid::regprocedure::text, f.proowner from pg_catalog.pg_proc f where f.pronamespace in (to_regnamespace('icd_workbench'), to_regnamespace('icd_governed'))) x
    where pg_get_userbyid(x.owner) <> 'icd_owner' order by x.name not like 'the schema %', x.name limit 1;
  if bad is not null then raise exception 'There is a schema icd_governed, but % instead of icd_owner. So this is not the protection as ICD Workbench makes it. Nothing in it was run. Find out who made it. Nothing was changed.', bad; end if;
end $icd_look$;
-- Nobody saves half under one form and half under the other, and of two runs of this script the second finds the work done.
lock table icd_workbench.meta, icd_workbench.projects, icd_workbench.project_parts, icd_workbench.signals, icd_workbench.subsystems, icd_workbench.messages, icd_workbench.devices, icd_workbench.device_types, icd_workbench.buses, icd_workbench.bus_types, icd_workbench.realizations, icd_workbench.message_roles, icd_workbench.definition_revisions, icd_workbench.interface_revisions, icd_workbench.subscriptions, icd_workbench.software_mappings, icd_workbench.discrete_links, icd_workbench.connectors, icd_workbench.connector_types, icd_workbench.sampling_methods, icd_workbench.dispositions, icd_workbench.approval_records, icd_workbench.history, icd_workbench.baselines, icd_workbench.last_changed, icd_workbench.integration_records, icd_workbench.message_signals, icd_workbench.routing, icd_workbench.ports, icd_workbench.frames, icd_workbench.frame_fields, icd_workbench.published_messages in access exclusive mode;
lock table icd_governed.meta, icd_governed.projects, icd_governed.rights, icd_governed.events, icd_governed.refused, icd_governed.contributors in access exclusive mode;
-- Governed projects that may stay closed, as a list of names in JSON, such as '["Old rig"]'. Leave it empty until this script has named one that
-- cannot be read, and nobody needs it any more. All records of such a project stay, and nobody can open it.
select set_config('icd_update.may_stay_closed', '[]', true) as projects_that_may_stay_closed;
do $icd_look$
begin
  if coalesce((select format from icd_governed.meta), 0) < 1 then raise exception 'The protection in this database has a form that ICD Workbench never made. Look at what was changed. Nothing was changed.'; end if;
  if (select format from icd_governed.meta) = 5 then raise exception 'The protection in this database is up to date already. Nothing was changed.'; end if;
  if (select format from icd_governed.meta) > 5 then raise exception 'The protection in this database is of a newer form than this script knows. Nothing was changed.'; end if;
  if (select shape from icd_governed.meta) is distinct from icd_governed.shape() then raise exception 'The protection in this database is not as it was set up. Look at what was changed, and then run: select icd_governed.protect(); Nothing was changed.'; end if;
end $icd_look$;

do $icd_put$
begin
  if (select format from icd_governed.meta) = 1 then execute $icd_protection$
<<< form-2.sql >>>
$icd_protection$;
  end if;
end $icd_put$;
do $icd_put$
begin
  if (select format from icd_governed.meta) = 2 then execute $icd_protection$
<<< form-3.sql >>>
$icd_protection$;
  end if;
end $icd_put$;
do $icd_put$
begin
  if (select format from icd_governed.meta) = 3 then execute $icd_protection$
<<< form-4.sql >>>
$icd_protection$;
  end if;
end $icd_put$;
do $icd_put$
begin
  if (select format from icd_governed.meta) = 4 then execute $icd_protection$
<<< form-5.sql >>>
$icd_protection$;
  end if;
end $icd_put$;

-- Whether each governed project can be read by the version of ICD Workbench that made this script.
do $icd_look$
declare
  left_closed jsonb := current_setting('icd_update.may_stay_closed')::jsonb;
  bad text;
begin
  select string_agg(format('"%s": %s', w.name, x.what), '; ' order by w.name) into bad from icd_governed.projects g join icd_workbench.projects w on w.id = g.project_id
    cross join lateral (select icd_governed.unreadable(g.project_id)) x (what) where x.what is not null and not left_closed ? w.name;
  if bad is not null then raise exception 'ICD Workbench could not open these governed projects after the update, as it cannot read what is named: %. Somebody who may edit the project mends it or takes it out, and commits that, before this script runs again. What is recorded in a commit or a release cannot be mended. To bring the others up to date all the same, write the name of the project into the line "icd_update.may_stay_closed" of this script. Nothing was changed.', bad; end if;
end $icd_look$;
select w.name as project_that_stays_closed, icd_governed.unreadable(w.id) as cannot_be_read
from icd_workbench.projects w join icd_governed.projects g on g.project_id = w.id where current_setting('icd_update.may_stay_closed')::jsonb ? w.name and icd_governed.unreadable(w.id) is not null order by 1;

-- What approvals and releases wait for, a line for each thing. No line means that there is nothing to do.
select p.name as project, f.x as approvals_and_releases_wait_for
from icd_workbench.projects p join icd_governed.projects g on g.project_id = p.id cross join lateral icd_governed.faults(p.id) f (x) order by 1, 2;

select format as protection, (select count(*) from icd_governed.projects) as governed_projects from icd_governed.meta;

-- Only tried.
rollback;
