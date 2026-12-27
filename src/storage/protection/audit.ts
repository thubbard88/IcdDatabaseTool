import { REFUSED, type Verb } from './common';

/**
 * What is written down, and does it stay? The events and the refusals, the sums over them, the rule that nobody changes a record, and
 * verify(), which finds what was changed all the same.
 */

/** How many refusals of one account are written down within a minute. */
const REFUSALS = 60;

/** The events of a project. */
export const EVENTS_TABLE = String.raw`-- Commits, approvals, revocations, releases, policies, rights and refusals. "data" is the record. Rows are only ever added.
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
create unique index on icd_governed.events (project_id, lower(data ->> 'label')) where data ->> 'action' = 'release';`;

/** What was refused. */
export const REFUSED_TABLE = String.raw`-- What was refused to somebody with a right in the project. Beside the events and not among them: an event needs the project to itself until
-- the transaction ends, and whoever may do nothing could so keep everybody waiting. So nothing here refers to another table either. Rows
-- are only ever added. As they are in no sum, a change by an administrator does not show.
create table icd_governed.refused (
  project_id bigint not null,
  number bigint generated always as identity primary key,
  at text not null,
  login text not null,
  login_id bigint not null,
  signed_in text,
  tried text not null,
  why text not null
);
create index on icd_governed.refused (project_id, number);
create index on icd_governed.refused (project_id, login_id, at collate "C");`;

/** The checksum, as the workbench works it out. */
export const SUMS = String.raw`-- Sums ------------------------------------------------------------------------------------------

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
$$;`;

/** The account and the time of the server on a record. */
export const SIGNED = String.raw`-- A record with the account that is signed in and the time of the server, whatever it said itself.
create function icd_governed.signed(v json, who text, at text) returns json language sql stable set search_path = pg_catalog, pg_temp as $$
  select json_object_agg(key, value order by n) from (
    select key, value, n from json_each(v) with ordinality x (key, value, n) where key not in (who, at)
    union all select who, to_json(session_user::text), 1000001
    union all select at, to_json(to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), 1000002) x
$$;`;

/** Adds an event. */
export const RECORD = String.raw`create function icd_governed.record(p bigint, what text, more json) returns bigint language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  body json;
  next_sum text;
begin
  select * into strict s from icd_governed.projects where project_id = p;
  select row_to_json(x) into body from (select p as project, s.events as number, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
    session_user as login, (select oid::bigint from pg_catalog.pg_roles where rolname = session_user) as "loginId", system_user as "signedIn", what as action) x;
  body := (rtrim(body::text, '}') || ',' || ltrim(more::text, '{'))::json;
  next_sum := icd_governed.sum_of(s.last_sum || body::text);
  insert into icd_governed.events (project_id, number, data, previous, sum) values (p, s.events, body, s.last_sum, next_sum);
  update icd_governed.projects set last_sum = next_sum where project_id = p;
  return s.events;
end $$;`;

/** Ends an act that is refused, and writes the refusal down. */
export const REFUSALS_KEPT = String.raw`-- Ends an act. What it did is undone, and with it the lock on the project, so that a refusal holds nobody up. See refused_act().
create function icd_governed.refuse(why text) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  raise exception using errcode = '${REFUSED}', message = why;
end $$;
-- An error would undo the record of the attempt, so a refusal is an answer.
create function icd_governed.refused_act(p bigint, what text, reason text) returns json language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  -- At most ${REFUSALS} of an account within a minute, so that nobody buries those of others. The answer is the same either way.
  insert into icd_governed.refused (project_id, at, login, login_id, signed_in, tried, why)
    select p, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), a.rolname, a.oid::bigint, system_user, what, reason || case when n.n = ${REFUSALS - 1} then ' (Further refusals of this account within a minute are not written down.)' else '' end
    from pg_catalog.pg_roles a cross join lateral (select count(*) as n from icd_governed.refused r where r.project_id = p and r.login_id = a.oid::bigint
      and r.at collate "C" > to_char((clock_timestamp() - interval '1 minute') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) n
    where a.rolname = session_user and n.n < ${REFUSALS};
  return json_build_object('ok', false, 'why', case when icd_governed.may(p, 'read') then reason else 'There is no such project for this account.' end);
end $$;`;

/** Works out every sum again. */
export const VERIFY = (verb: Verb, more = '') => String.raw`-- What does not fit together. "known" is a number and a sum from an export that was kept elsewhere: without one, somebody
-- who may change everything can work all sums out again.
${verb} function icd_governed.verify(p bigint, known_number bigint default null, known_sum text default null) returns setof text
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with mine as (select * from icd_governed.events where project_id = p and icd_governed.may(p, 'read')),
  said as (select distinct on (data ->> 'about') data ->> 'about' as record, data -> 'after' as after from mine where action = 'decide' order by data ->> 'about', number desc),
  sealed as (
    select 'history' as t, data ->> 'id' as record, 0 as copy, data ->> 'seal' as seal from mine where action = 'commit'
    union all select 'baselines', data ->> 'label', 0, data ->> 'seal' from mine where action = 'release'
    union all select x ->> 'in', x ->> 'record', (x ->> 'copy')::integer, x ->> 'seal' from mine, json_array_elements(data -> 'earlier') x where action = 'governed' and not (x ->> 'in' = 'dispositions' and x ->> 'record' in (select record from said))
    union all select 'dispositions', record, 0, icd_governed.sum_of(after::text) from said where json_typeof(after) <> 'null'),
  held as (
    select 'history' as t, record, copy, data from icd_workbench.history where project_id = p
    union all select 'baselines', record, copy, data from icd_workbench.baselines where project_id = p
    union all select 'approval_records', record, copy, data from icd_workbench.approval_records where project_id = p
    union all select 'dispositions', record, copy, data from icd_workbench.dispositions where project_id = p)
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
  -- Such a part says where its records are. One that holds something itself would be read in their place.
  union all select format('The part %s does not lead to its records.', k) from unnest('{history,baselines,dispositions,approvalRecords}'::text[]) k
    where icd_governed.may(p, 'read') and not exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = k and x.kind = 'list')
  union all select 'What the project shows as its rules are not the ones that hold.' from icd_governed.projects s where s.project_id = p and icd_governed.may(p, 'read')
    and (select count(*) from icd_workbench.project_parts x where x.project_id = p and (x.name = 'approvals' and x.value::jsonb = to_jsonb(s.required) or x.name = 'missingApprovals' and x.value #>> '{}' = 'block')) <> 2
  union all select 'The release the project says it is based on is not the last one.' from (select data ->> 'label' as label from mine where action = 'release' order by number desc limit 1) r
    where not exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'baseline' and x.value #>> '{}' = r.label)
  union all select 'The rules are not the ones that were last set.' from icd_governed.projects s where s.project_id = p and exists (select from mine)
    and (to_json(s.required)::text || s.self_approval) is distinct from (select (data -> 'required')::text || (data ->> 'selfApproval') from mine where action in ('policy', 'governed') order by number desc limit 1)${more}
$$;`;

/** Keeps a record from being changed or removed, also by the owner of the tables. */
export const KEEP = String.raw`-- What the server does by itself -----------------------------------------------------------------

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
  -- A project that became governed after this transaction began is not seen here. wrote() turns that away.
  raise exception '% of % is not allowed: these records stay as they are.', tg_op, tg_table_name using errcode = '42501';
end $$;`;
