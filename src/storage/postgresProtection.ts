import { APPROVE, AUTHORS, COUNTING, RELEASE, REVOKE } from './protection/approvals';
import { EVENTS_TABLE, KEEP, RECORD, REFUSALS_KEPT, REFUSED_TABLE, SIGNED, SUMS, VERIFY } from './protection/audit';
import { COMMIT, COMMIT_IS, COMMIT_ORDERED, COMMIT_SPELLED, COMMIT_WAITS, DECIDE, GOVERN, GOVERN_IS, GOVERN_SAYS_3, GOVERN_SAYS_4, GOVERN_SAYS_5, PROJECTS_TABLE, PUT_PART, SPELLED, STANDING, TAKE } from './protection/commits';
import { CHECKERS, CHECKERS_TABLE, EVIDENCE_TABLE, FITTING, RECORD_CHECK, RELEASE_4, REPORT_ERROR, ROWS_4, ROWS_5, STANDING_4, TO_CHECK, VERIFY_4 } from './protection/evidence';
import { POLICY, POLICY_COLUMNS } from './protection/policy';
import { FITS_5, INTEGRATION_READS_1, INTEGRATION_READS_2, NAMES, READABLE, SHAPE_DATA, SHAPES, SHAPES_ARE, TWICE, UNORDERED, UNREADABLE, UNREADABLE_IS } from './protection/readable';
import { ABOVE_3, CALLS_4, GRANTS, GRANTS_3, GRANTS_4, MAY, OWNERS, RIGHT_TO_CHECK, RIGHTS_TABLE, ROLES, SET_POLICY, SET_POLICY_4, SET_RIGHT, SET_RIGHT_4, SHUT_3 } from './protection/rolesAndRights';
import { COMPARED, FAULTS_4, NOTHING_OF_OTHERS, PROBLEMS, PROBLEMS_3, RIGHTS_3, SHAPE, SHAPE_ALSO_3, SHAPE_ALSO_4, STRUCTURE } from './protection/schemaGuards';
import { CLOSED_1, CLOSED_3, CONTRIBUTORS_TABLE, ROWS, SAVED, TALLY, COUNTED_NOW, COUNTED_BEFORE, NOTED_5, TALLY_FIRST, WORKING, WROTE, WROTE_COUNTS, WROTE_INTEGRATION_1, WROTE_INTEGRATION_2, WROTE_IS, VIEWS_3 } from './protection/workingCopy';
import { COMMIT_ASKS, NEEDS, NEEDS_5, NEEDS_FIRST, NEEDS_FIRST_5, WROTE_NEEDS } from './protection/needs';
import { COMMIT_NOTES, CONTRIBUTORS_BY_PAIR, MOVED } from './protection/movedAccounts';
import { type Verb } from './protection/common';
import { SHAPES_1 } from './postgresShapes1';
import { SHAPES_2 } from './postgresShapes2';
import { SHAPES_4 } from './postgresShapes4';

/**
 * The protection of governed projects (docs/design/governed-projects.md), as
 * SQL that an administrator reads and then runs once on a database. It changes
 * no record of a project, and governs none: that is `icd_governed.govern`.
 *
 * Nothing in the extension runs it, or offers it, so far. Needs PostgreSQL 16.
 * It protects against changes by users. The administrator of the database can
 * switch it off.
 *
 * This file only puts it together: which piece comes when, in an installation
 * and in an upgrade. The pieces are in `protection/`, a module for each
 * question of a reviewer (docs/design/governed-security.md). What comes out is
 * held to the letter by test/governed/installed.test.ts.
 */

export { GOVERNED } from './protection/common';

/**
 * How a script for an administrator begins. Whoever made the tables may have left something in the database that runs as soon as an
 * administrator names it, so names of the server are looked for in the server alone, and nothing is read or called before it is known
 * whose it is. A policy of somebody else is an error and is not asked.
 */
export const BEGIN = `begin isolation level read committed;
set local search_path = pg_catalog, pg_temp;
set local row_security = off;`;
/** The first line of such a script, before any name in it: the encoding is that of the file, whatever the console has. */
export const ENCODING = `set client_encoding = 'UTF8';`;

/** Sets up what the pieces above need on the tables that are there. One function, in steps. */
const PROTECT = (verb: Verb, closed: typeof CLOSED_1, grants = GRANTS(), views = '', also?: typeof ROWS_4) => String.raw`-- Sets up owners, row security, triggers and rights on the tables that are there. It has to run again when a new form of them
-- brings more: the workbench does that in the same transaction. Each governed project then gets an event.
${verb} function icd_governed.protect() returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  t record;
  g record;
  editable text;
  what text;
  closed text := (select string_agg(quote_literal(k), ', ') from jsonb_array_elements_text(icd_governed.shapes() -> 'closed') k);
begin
${NOTHING_OF_OTHERS}

${OWNERS}

${ROWS(closed, views, also)}

${grants}

  update icd_governed.meta set shape = icd_governed.shape();
  for g in select project_id from icd_governed.projects order by project_id loop
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'protected', (select json_build_object('tables', m.format, 'protection', n.format, 'shape', n.shape) from icd_workbench.meta m, icd_governed.meta n));
  end loop;
end $$;`;

/** The form of this protection. */
const META_TABLE = String.raw`-- One row: the form of this protection, numbered by itself, and what protect() left, to see whether that was changed since.
create table icd_governed.meta (
  only_row boolean primary key default true check (only_row),
  format integer not null,
  shape text not null default ''
);
insert into icd_governed.meta (format) values (1);`;

/** Form 1. As with the tables (postgresTables.ts), a form that a database holds already is never edited: the next one is one more entry below. */
const FORM_1 = `${[
  ROLES,
  String.raw`-- A schema of its own: "grant ... on all tables in schema icd_workbench" must not reach it.
create schema icd_governed;`,
  STRUCTURE, COMPARED,
  META_TABLE, PROJECTS_TABLE, RIGHTS_TABLE, EVENTS_TABLE, REFUSED_TABLE, CONTRIBUTORS_TABLE,
  MAY, SUMS,
  `${SHAPES_ARE}\n${SHAPE_DATA('create', SHAPES_1)}`, READABLE, NAMES,
  SIGNED, WORKING, TWICE, `${UNREADABLE_IS}\n${UNREADABLE('create', INTEGRATION_READS_1)}`,
  TAKE('create'), RECORD, REFUSALS_KEPT, PUT_PART, AUTHORS, COUNTING,
  SHAPE('create'), PROBLEMS,
  `${COMMIT_IS}\n${COMMIT('create')}`, APPROVE, REVOKE, RELEASE(), DECIDE, SET_POLICY, SET_RIGHT('create'),
  `${GOVERN_IS}\n${GOVERN('create', '4, 5')}`,
  STANDING('create'), VERIFY('create'),
  KEEP, `${WROTE_IS}\n${WROTE('create', WROTE_INTEGRATION_1)}`, SAVED('create', '1004, 1005'),
  PROTECT('create', CLOSED_1),
  'select icd_governed.protect();',
].join('\n\n')}\n`;

/**
 * Form 2 takes the flight software variable of a discrete (#338): a record with `discreteId` and without a signal, which form 1
 * refuses, and a project in form 6, which holds one. And it takes the lists of names of software endpoints (#339), and holds the format
 * of the integration data to what is there. The server also holds what the checks learned since version 0.0.30 to its shape (`strapped`,
 * `portChanges` and the needs of an interface input), which form 1 takes as it is. Nothing that was recorded is touched.
 */
const FORM_2 = String.raw`do $$
begin
  if (select format from icd_governed.meta) is distinct from 1 then raise exception 'This step is for form 1 of the protection, and this database has another. Nothing was changed.'; end if;
end $$;

${SHAPE_DATA('create or replace', SHAPES_2)}

${SAVED('create or replace', '1004, 1005, 1006')}

${GOVERN('create or replace', '4, 5, 6')}

${UNREADABLE('create or replace', INTEGRATION_READS_2)}

${WROTE('create or replace', WROTE_INTEGRATION_2)}

update icd_governed.meta set format = 2;
select icd_governed.protect();
`;

/**
 * Form 3 looks at more of what an account can have: also at roles that it may take on, by however many steps, at rights to settings, and at
 * rights to the tables of the protection. A commit waits where the working copy holds an edit that nobody is noted for. It says by what an
 * account is above the rules, and tells the administrator what stands in the
 * way of an approval. And whoever asks which projects are closed to them gets ranges, which do not say what is governed.
 * No record, rule, right in a project or approval is touched, and nothing that a project may hold is another one.
 */
/** Half of what the program can tell apart as a number. */
const HIGHEST = String(2 ** 52);
const FORM_3 = String.raw`do $$
declare
  t record;
  top bigint;
begin
  if (select format from icd_governed.meta) is distinct from 2 then raise exception 'This step is for form 2 of the protection, and this database has another. Nothing was changed.'; end if;
  -- shut() closes up to the highest number of a governed project, so new ones have to come after it. Unlike setval() this goes back with the
  -- transaction. nextval() has the server take the number as given.
  select max(project_id) into top from icd_governed.projects;
  if top > coalesce(pg_sequence_last_value(pg_get_serial_sequence('icd_workbench.projects', 'id')::regclass), 0) then
    if top > ${HIGHEST} then
      raise exception 'The governed project "%" has the number %, which did not come from the server and leaves too few for new projects. Copy the project into another database with "ICD Workbench: Copy Project", and govern the copy there. Nothing was changed, and this database goes on as it is.', (select name from icd_workbench.projects where id = top), top;
    end if;
    select max(id) into top from icd_workbench.projects where id <= ${HIGHEST};
    execute format('alter table icd_workbench.projects alter column id restart with %s', top);
    perform nextval(pg_get_serial_sequence('icd_workbench.projects', 'id')::regclass);
  end if;
  -- They rest on the function that is made anew below. protect() makes them again, before this transaction ends.
  for t in select l.polname as name, l.polrelid::regclass as rel from pg_catalog.pg_policy l join pg_catalog.pg_class c on c.oid = l.polrelid where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    execute format('drop policy %I on %s', t.name, t.rel);
  end loop;
end $$;
drop function icd_governed.shut(text);

${SHUT_3}

${ABOVE_3}

${CONTRIBUTORS_BY_PAIR}

${MOVED}

${TALLY}

${TALLY_FIRST}

${WROTE('create or replace', WROTE_INTEGRATION_2, WROTE_COUNTS)}

${COMMIT('create or replace', COMMIT_WAITS, COMMIT_NOTES)}

${SHAPE('create or replace', SHAPE_ALSO_3, RIGHTS_3)}

${PROBLEMS_3}

${GOVERN('create or replace', '4, 5, 6', GOVERN_SAYS_3)}

${PROTECT('create or replace', CLOSED_3, GRANTS(GRANTS_3), VIEWS_3)}

update icd_governed.meta set format = 3;
select icd_governed.protect();
`;

/**
 * Form 4 holds a governed project to a release policy (docs/design/release-policy.md), where it has one, and takes the report of an account
 * that can only check. A project without a policy goes on as before. No record, rule, right or approval in a project is touched. What a
 * project says that it needs is made from what is in it, and one that already holds what comes to the design with this form waits for settle().
 */
const FORM_4 = String.raw`do $$
begin
  if (select format from icd_governed.meta) is distinct from 3 then raise exception 'This step is for form 3 of the protection, and this database has another. Nothing was changed.'; end if;
end $$;
-- They are made anew below, and take more than before.
drop function icd_governed.set_policy(bigint, text[], boolean, text);
drop function icd_governed.release(bigint, integer, text, integer, text, json, text, text);
-- From here on only the server writes this part. No governed project has a release policy yet, so nothing by that name says one.
alter table icd_workbench.project_parts disable trigger wrote_gone;
delete from icd_workbench.project_parts where name = 'releasePolicy' and project_id in (select project_id from icd_governed.projects);
alter table icd_workbench.project_parts enable trigger wrote_gone;

${POLICY_COLUMNS}

${RIGHT_TO_CHECK}

${CHECKERS_TABLE}

${EVIDENCE_TABLE}

${COUNTED_BEFORE}

${SHAPE_DATA('create or replace', SHAPES_4)}

${COUNTED_NOW}

${TAKE('create or replace')}

${POLICY}

${NEEDS}

${NEEDS_FIRST}

${SPELLED}

${COMMIT('create or replace', COMMIT_WAITS, COMMIT_NOTES, `${COMMIT_ASKS}${COMMIT_SPELLED}`)}

${CHECKERS}

${FITTING}

${REPORT_ERROR}

${TO_CHECK}

${RECORD_CHECK}

${RELEASE(RELEASE_4)}

${SET_POLICY_4}

${SET_RIGHT('create or replace', SET_RIGHT_4)}

${WROTE('create or replace', WROTE_INTEGRATION_2, WROTE_COUNTS, WROTE_NEEDS)}

${SAVED('create or replace', '1004, 1005, 1006, 1007')}

${GOVERN('create or replace', '4, 5, 6, 7', GOVERN_SAYS_4)}

${STANDING('create or replace', STANDING_4)}

${VERIFY('create or replace', VERIFY_4)}

${SHAPE('create or replace', SHAPE_ALSO_4, RIGHTS_3)}

${FAULTS_4}

${PROTECT('create or replace', CLOSED_3, GRANTS(GRANTS_4, CALLS_4), VIEWS_3, ROWS_4)}

update icd_governed.meta set format = 4;
select icd_governed.protect();
`;

/**
 * Form 5 takes software as blocks (#428, docs/design/software-blocks.md). Blocks and their types are of the design: whoever writes them is an
 * author, and a commit, an approval and a release hold for them as for the rest. Where a block is drawn and where its files are is beside the
 * design, as software endpoints are: it takes the right to edit, makes nobody an author, and ends no approval. No record, rule, right or
 * approval is touched. No version stored a block in a governed project before. Where SQL did, the project says so from here on, and waits for settle().
 */
const FORM_5 = String.raw`do $$
begin
  if (select format from icd_governed.meta) is distinct from 4 then raise exception 'This step is for form 4 of the protection, and this database has another. Nothing was changed.'; end if;
end $$;

${FITS_5}

${COUNTED_BEFORE}

${SHAPE_DATA('create or replace', SHAPES)}

${COUNTED_NOW}

${NEEDS_5}

${NEEDS_FIRST_5}

${UNORDERED}

${COMMIT('create or replace', COMMIT_WAITS, COMMIT_NOTES, `${COMMIT_ASKS}${COMMIT_SPELLED}${COMMIT_ORDERED}`)}

${WROTE('create or replace', WROTE_INTEGRATION_2, WROTE_COUNTS, WROTE_NEEDS, NOTED_5)}

${GOVERN('create or replace', '4, 5, 6, 7', GOVERN_SAYS_5)}

${PROTECT('create or replace', CLOSED_3, GRANTS(GRANTS_4, CALLS_4), VIEWS_3, ROWS_5)}

update icd_governed.meta set format = 5;
select icd_governed.protect();
`;

const FORMS = [FORM_1, FORM_2, FORM_3, FORM_4, FORM_5];
/** From this form on the server takes the flight software variable of a discrete, and a list of names. */
export const TAKES_DISCRETES = 2;
export const TAKES_LISTS = 2;
/** From this form on it holds a release policy, and takes the reports of a checker. */
export const TAKES_POLICY = 4;

/** The form of the protection this version knows. It is numbered apart from the tables. */
export const PROTECTION_FORMAT = FORMS.length;

/** Added to the form of a project when it is governed, so that a version which does not know governed projects leaves it alone. */
export const GOVERNED_FROM = 1000;

/** The same without its transaction, for a script that does more in one. `last`: only up to that form, as an older version makes it. */
export const protectionForms = (last = PROTECTION_FORMAT): string => FORMS.slice(0, last).join('\n');
/** What takes a database on from the form it has: each step for itself, as only those that are missing are run. */
export const protectionSteps = (): { from: number; sql: string }[] => FORMS.slice(1).map((sql, i) => ({ from: i + 1, sql }));
/** What an administrator runs, in one transaction, on a database whose tables are up to date. */
export const protectionScript = (): string => `${ENCODING}\n${BEGIN}\n\n${protectionForms()}\ncommit;\n`;
