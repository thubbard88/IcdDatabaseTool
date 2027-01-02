import { LOOK_AT_MEMBERS } from './protection/rolesAndRights';
import { GOVERNED_TABLES, HELD, LOOK_AT_OWNERS } from './protection/schemaGuards';
import { BEGIN, ENCODING, protectionForms, PROTECTION_FORMAT, protectionSteps } from './postgresProtection';

/** Makes a project of a database governed: what an administrator reads, and then runs with psql or any other tool for PostgreSQL. */

export interface MoveOver {
  project: string;
  /** The account of the first project manager. */
  manager: string;
  /** Approvals that a release needs. */
  required: string[];
  selfApproval: boolean;
  reason: string;
  /** Does everything and takes it back at the end, to see whether it would go. */
  check?: boolean;
}

/** As text in SQL, whatever the setting for backslashes. */
const text = (s: string) => `${s.includes('\\') ? 'E' : ''}'${s.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`;
/** A name in a comment, where a new line would end it. */
const shown = (s: string) => JSON.stringify(s);

/** One transaction. Whatever fails in it raises an error, and then nothing of it is kept. */
export const moveOverScript = (m: MoveOver): string => `${ENCODING}
-- Makes the project ${shown(m.project)} governed, with the account ${shown(m.manager)} as project manager.
-- Made by ICD Workbench. Read it, back up the database, ask everybody to save, and then run it as an administrator of the database.
-- It is one transaction. It looks first, and when anything is not as it has to be it stops with the reason and changes nothing.
--   1. It looks for the tables, the account of the project manager, and who could have changed what it is about to use. It asks the
--      server only, and runs nothing that somebody else left in the database.
--   2. It puts the protection into the database, where it is not there yet. That changes no record. Accounts that own the
--      tables of ICD Workbench lose them, and go on working as members of icd_members.
--   3. It looks through every record of the project, seals the earlier ones as they are, and governs the project.
--      Earlier approvals stay to the letter, are marked as not verified and never count.
-- A governed project is not made an ordinary one again. The way back is a copy, made with "ICD Workbench: Copy Project".${m.check ? '\n-- THIS ONE ONLY TRIES IT: at the end it takes everything back.' : ''}

${BEGIN}
select set_config('icd_move.project', ${text(m.project)}, true) as project, set_config('icd_move.manager', ${text(m.manager)}, true) as manager;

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
  ${LOOK_AT_MEMBERS}
  ${LOOK_AT_OWNERS}
  end if;
end $icd_look$;

-- 2 ------------------------------------------------------------------------------------------------
do $icd_put$
begin
  if to_regnamespace('icd_governed') is null then execute $icd_protection$
${protectionForms()}
$icd_protection$;
  end if;
end $icd_put$;
do $icd_look$
declare
  held integer;
begin
  if (select format from icd_governed.meta) is null then raise exception 'The protection in this database does not say which form it has. Look at what was changed. Nothing was changed.'; end if;
  if (select format from icd_governed.meta) < ${PROTECTION_FORMAT} then raise exception 'The protection in this database is of an older form. Bring it up to date first, with the script of: icd-workbench govern update. Nothing was changed.'; end if;
  if (select format from icd_governed.meta) <> ${PROTECTION_FORMAT} then raise exception 'The protection in this database is of another form than this script knows. Use the version of ICD Workbench that fits it. Nothing was changed.'; end if;
  if (select shape from icd_governed.meta) is distinct from icd_governed.shape() then raise exception 'The protection in this database is not as it was set up. Look at what was changed, and then run: select icd_governed.protect(); Nothing was changed.'; end if;
  select format into held from icd_workbench.projects where name = current_setting('icd_move.project');
  if held is null then raise exception 'There is no project "%" in this database, or this account may not see it. Nothing was changed.', current_setting('icd_move.project'); end if;
  if held >= 1000 then raise exception 'The project "%" is governed already. Nothing was changed.', current_setting('icd_move.project'); end if;
end $icd_look$;

-- 3 ------------------------------------------------------------------------------------------------
select icd_governed.govern((select id from icd_workbench.projects where name = ${text(m.project)}), ${text(m.manager)}, array[${m.required.map(text).join(', ')}]::text[], ${m.selfApproval}, ${text(m.reason)});
-- The project manager has to be able to read, and to call the functions. An editor also needs icd_members, which this does not give.
do $icd_give$
begin
  if not pg_has_role(current_setting('icd_move.manager'), 'icd_readers', 'member') then execute format('grant icd_readers to %I', current_setting('icd_move.manager')); end if;
end $icd_give$;

select p.name as project, r.login as project_manager, g.required as approvals, g.self_approval as own_work_may_be_approved,
  (select count(*) from icd_workbench.history where project_id = p.id) as earlier_commits, (select count(*) from icd_workbench.baselines where project_id = p.id) as earlier_releases,
  (select count(*) from icd_workbench.approval_records where project_id = p.id) as earlier_approvals_that_do_not_count
from icd_workbench.projects p join icd_governed.projects g on g.project_id = p.id join icd_governed.rights r on r.project_id = p.id
where p.name = ${text(m.project)};

${m.check ? '-- Only tried.\nrollback;' : 'commit;'}
`;

/** What brings the protection of a database up to date, for the projects that are governed in it already. Changes no record, right or rule. */
export const protectionUpdateScript = (check = false): string => `${ENCODING}
-- Brings the protection of governed projects in this database to form ${PROTECTION_FORMAT}.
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
-- whether the version of now can read each of them, and stops where it cannot: then nothing was changed, and the versions in use go on.${check ? '\n-- THIS ONE ONLY TRIES IT: at the end it takes everything back.' : ''}

${BEGIN}

do $icd_look$
declare
  bad text;
begin
  if to_regnamespace('icd_governed') is null then raise exception 'This database has no protection, so there is nothing to bring up to date. Nothing was changed.'; end if;
  ${LOOK_AT_MEMBERS}
  ${LOOK_AT_OWNERS}
end $icd_look$;
-- Nobody saves half under one form and half under the other, and of two runs of this script the second finds the work done.
lock table ${HELD} in access exclusive mode;
lock table ${GOVERNED_TABLES} in access exclusive mode;
-- Governed projects that may stay closed, as a list of names in JSON, such as '["Old rig"]'. Leave it empty until this script has named one that
-- cannot be read, and nobody needs it any more. All records of such a project stay, and nobody can open it.
select set_config('icd_update.may_stay_closed', '[]', true) as projects_that_may_stay_closed;
do $icd_look$
begin
  if coalesce((select format from icd_governed.meta), 0) < 1 then raise exception 'The protection in this database has a form that ICD Workbench never made. Look at what was changed. Nothing was changed.'; end if;
  if (select format from icd_governed.meta) = ${PROTECTION_FORMAT} then raise exception 'The protection in this database is up to date already. Nothing was changed.'; end if;
  if (select format from icd_governed.meta) > ${PROTECTION_FORMAT} then raise exception 'The protection in this database is of a newer form than this script knows. Nothing was changed.'; end if;
  if (select shape from icd_governed.meta) is distinct from icd_governed.shape() then raise exception 'The protection in this database is not as it was set up. Look at what was changed, and then run: select icd_governed.protect(); Nothing was changed.'; end if;
end $icd_look$;

${protectionSteps().map(({ from, sql }) => `do $icd_put$
begin
  if (select format from icd_governed.meta) = ${from} then execute $icd_protection$
${sql}
$icd_protection$;
  end if;
end $icd_put$;`).join('\n')}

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

${check ? '-- Only tried.\nrollback;' : 'commit;'}
`;
