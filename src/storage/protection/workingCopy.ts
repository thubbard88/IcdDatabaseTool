import { INTEGRATION_READS_1, INTEGRATION_READS_2, PART_READS, ROW_READS } from './readable';
import type { Verb } from './common';

/**
 * Who may write to the working copy, and what follows from it? Row security says which rows an account sees and writes. After each
 * statement wrote() looks once more, refuses what belongs to the records, and writes down who is an author.
 */

/** What form 1 looks at in a row of integration_records. */
export const WROTE_INTEGRATION_1 = `    elsif tg_op = 'DELETE' then null;
    elsif tg_table_name = 'integration_records' then
      select x.id into bad from arrived x where x.project_id = p and not ${INTEGRATION_READS_1} limit 1;`;
/** The number in the row of the format. Other kinds may have a field of that name. */
const NUMBER_IN = (row: string) => `case when ${row}.kind = 'format' then (${row}.data ->> 'format')::integer end`;
const ROWS_OF = (row: string, kind: string) => `icd_workbench.integration_records ${row} where ${row}.project_id = p and ${row}.kind = '${kind}'`;
/**
 * In form 2 the format also goes with what is there: a list of names needs 3, and the number only goes down from 3, once no list is
 * left, and not below 2 while a signal binding says where it belongs (`saysPath`). Its row is not taken away or renamed.
 */
export const WROTE_INTEGRATION_2 = `    elsif tg_table_name = 'integration_records' then
      if tg_op <> 'DELETE' then
        select x.id into bad from arrived x where x.project_id = p and not ${INTEGRATION_READS_2} limit 1;
        if bad is null and exists (select from ${ROWS_OF('l', 'symbolList')}) and not exists (select from ${ROWS_OF('f', 'format')} and ${NUMBER_IN('f')} >= 3) then
          raise exception 'A list of names needs integration data in format 3.' using errcode = '22023';
        end if;
      end if;
      -- By itself: with an insert there is no table "changed" to ask.
      if bad is null and tg_op <> 'INSERT' then
        if exists (select from changed x where x.project_id = p and x.kind = 'format' and not exists (select from ${ROWS_OF('f', 'format')} and f.id = x.id
          and (${NUMBER_IN('f')} >= ${NUMBER_IN('x')} or ${NUMBER_IN('x')} = 3 and not exists (select from ${ROWS_OF('l', 'symbolList')})
            and (${NUMBER_IN('f')} = 2 or not exists (select from ${ROWS_OF('b', 'signalBinding')} and coalesce(b.data -> 'frameId', b.data -> 'port', b.data -> 'unassigned', b.data -> 'discreteId') is not null))))) then
          raise exception 'The format of the integration data does not go back while something in it needs it.' using errcode = '22023';
        end if;
      end if;
    elsif tg_op = 'DELETE' then null;`;

/** After each statement, by anybody but the functions of the protection. */
export const WROTE = (verb: Verb, integration: string) => String.raw`${verb} function icd_governed.wrote() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  touched bigint[] := '{}';
  p bigint;
  known jsonb := icd_governed.shapes();
  bad text;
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
        select x.name into bad from arrived x where x.project_id = p and not ${PART_READS} limit 1;
      end if;
${integration}
    else
      select x.record into bad from arrived x cross join (select k.key, k.value ->> 'form' as form from jsonb_each(known -> 'tables') k where k.value ->> 'table' = tg_table_name) t where x.project_id = p
        and not ${ROW_READS} limit 1;
      if bad is null and tg_table_name = 'devices' then
        bad := icd_governed.twice(p);
        if bad is not null then raise exception 'ICD Workbench could not open the project with the LRU % in it twice.', bad using errcode = '22023'; end if;
      end if;
    end if;
    if bad is not null then raise exception 'ICD Workbench could not read % in % as it is written here.', bad, tg_table_name using errcode = '22023'; end if;
    -- Renewed also when it is there, so that a commit with an older view does not take it away.
    if tg_argv[0] = 'author' then
      insert into icd_governed.contributors (project_id, login_id, login) select p, oid, rolname from pg_catalog.pg_roles where rolname = session_user
        on conflict (project_id, login_id) do update set login = excluded.login;
    end if;
  end loop;
  return null;
end $$;`;

/** The row of the project itself: its name, its form and who saved it. */
export const SAVED = (verb: Verb, forms: string) => String.raw`${verb} function icd_governed.saved() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select from icd_governed.projects g where g.project_id = old.id) then
    if new.id <> old.id or new.name <> old.name then raise exception 'A governed project keeps its name.' using errcode = '42501'; end if;
    if new.format not in (${forms}) or new.format < old.format then raise exception 'A governed project stays one, and its form does not go back.' using errcode = '42501'; end if;
    new.saved_by := session_user;
    new.saved_at := now();
  end if;
  return new;
end $$;`;

/** Who wrote to the working copy since a commit held all of it. */
export const CONTRIBUTORS_TABLE = String.raw`-- Who wrote to the working copy, until a commit holds all that is in it. One that leaves edits out leaves their authors here.
create table icd_governed.contributors (
  project_id bigint not null references icd_governed.projects,
  login_id oid not null,
  login name not null,
  primary key (project_id, login_id)
);`;

/** The design in the working copy. */
export const WORKING = String.raw`-- The design in the working copy, put together as the workbench does.
create function icd_governed.working(p bigint) returns json language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  t record;
  part json;
  whole text := '';
begin
  for t in select x.name, x.kind, x.value, icd_governed.shapes() -> 'tables' -> x.name ->> 'table' as held from icd_workbench.project_parts x where x.project_id = p and icd_governed.shapes() -> 'design' @> to_jsonb(x.name) loop
    if t.kind = 'value' then part := t.value;
    elsif t.kind = 'list' then
      execute format('select coalesce(json_agg(data order by position, record collate "C", copy), ''[]'') from icd_workbench.%I where project_id = $1', t.held) into part using p;
    elsif t.kind = 'revised' then
      execute format($q$select coalesce(json_agg(json_build_object('id', id, 'revisions', revisions) order by first), '[]') from (
        select id, json_agg(revision order by n) as revisions, min(n) as first from (
          select data ->> 'of' as id, data -> 'revision' as revision, n, n - row_number() over (partition by data ->> 'of' order by n) as run
          from (select data, row_number() over (order by position, record collate "C", copy) as n from icd_workbench.%I where project_id = $1) x) x group by id, run) x$q$, t.held) into part using p;
    else return null;
    end if;
    whole := whole || ',' || to_json(t.name)::text || ':' || part::text;
  end loop;
  return ('{' || substr(whole, 2) || '}')::json;
end $$;`;

/** What stands before wrote() in form 1. */
export const WROTE_IS = String.raw`-- After each statement on a table of the workbench, by anybody but the functions here: the rules for rows once more, on the project as it is
-- now, as those go by what was so when the statement or the transaction began. The locks make a transaction with an older view of the
-- project fail, and hold up a commit until this one has ended. The first argument is 'closed' for a table of records, 'author' for one
-- whose changes make somebody an author, and otherwise 'edit'. A row that is moved to another project is written in both.`;

/** The condition of a policy: the project of a row is not closed for a right. `id` is the column with its number. */
type Closed = (id: string, wanted: string) => string;
export const CLOSED_1: Closed = (id, wanted) => `${id} <> all ((select icd_governed.shut(''${wanted}''))::bigint[])`;
/** From form 3 on shut() gives ranges. */
export const CLOSED_3: Closed = (id, wanted) => `not ${id} <@ (select icd_governed.shut(''${wanted}''))`;

/** A step of protect(): row security, policies and triggers of every table, and views that read as whoever asks. */
export const ROWS = (closed: Closed) => String.raw`  for t in select c.oid, c.relname as name, c.relnamespace::regnamespace as s from pg_catalog.pg_class c where c.relkind = 'r' and c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) loop
    execute format('alter table %s.%I enable row level security, no force row level security', t.s, t.name);
    for g in select polname as name from pg_catalog.pg_policy where polrelid = t.oid loop execute format('drop policy %I on %s.%I', g.name, t.s, t.name); end loop;
    if t.name = 'meta' then
      execute format('create policy seen on %s.%I for select using (true)', t.s, t.name);
      continue;
    end if;
    execute format('create policy seen on %s.%I for select using (${closed('%I', 'read')})', t.s, t.name, case when t.s::text = 'icd_workbench' and t.name = 'projects' then 'id' else 'project_id' end);
    continue when t.s::text = 'icd_governed' or t.name = 'meta';
    editable := case
      when t.name = 'projects' then '${closed('id', 'edit')}'
      when t.name in ('history', 'baselines', 'approval_records', 'dispositions') then '${closed('project_id', 'none')}'
      -- A part says in which form a collection is held, so whoever writes the row "baselines" decides what is read as the releases.
      when t.name = 'project_parts' then '${closed('project_id', 'none')} or ${closed('project_id', 'edit')}
        and name not in (' || closed || ')'
      else '${closed('project_id', 'edit')}' end;
    execute format('create policy added on icd_workbench.%I for insert with check (%s)', t.name, editable);
    execute format('create policy changed on icd_workbench.%I for update using (%s) with check (%s)', t.name, editable, editable);
    execute format('create policy removed on icd_workbench.%I for delete using (%s)', t.name, case when t.name = 'projects' then '${closed('id', 'none')}' else editable end);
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
  end loop;`;
