import type { Place } from '../../core/places';
import type { Reason } from '../../core/releaseEvaluation';
import { NEEDS_LAST, NEEDS_LAST_5 } from './needs';
import { RULES } from '../../core/releasePolicy';
import { LIMITS, said } from '../../core/stored/acts';
import { VALIDATION, type Shape } from '../../core/stored/validate';
import { REFUSED } from './common';

/**
 * Has somebody else checked what is to be released? Who is a checker, what a report has to say, what it is bound to, and whether there is
 * one that fits. See docs/design/release-policy.md, section 4. The server cannot see that a program ran. It knows which account said so, and
 * that this account can do nothing else.
 */

/** How long a report can be, in characters. It stays for good. */
export const REPORT_LENGTH = 20_000_000;
/** What ends record_check() where the report is there already: what it did goes back, with its lock, and that is no refusal. */
const THERE = 'ICD02';

const REASON_RULES = [...(Object.keys(RULES) as (keyof typeof RULES)[]), 'files', 'errors', 'standing', 'recheck', 'policy'] satisfies Reason['rule'][];
const EFFECTS = ['blocks', 'reported', 'optional', 'accepted'] satisfies Reason['effect'][];
const NATURES = ['failing', 'unassessed'] satisfies Reason['nature'][];
/** Where a reason leads (src/core/places.ts), so that a screen can go there. The words are not listed: a new screen needs no new form of the protection. */
const PLACE = { must: { screen: { like: '^[a-zA-Z]{1,40}$' } }, may: { param: 'text', target: { map: 'text' } } } satisfies { must: Record<'screen', Shape>; may: Record<Exclude<keyof Place, 'screen'>, Shape> };
/** An evaluation of src/core/releaseEvaluation.ts, as data. A checker adds "validation": the counts, and the accepted warnings that it found. */
export const REPORT_SHAPES = {
  report: {
    must: {
      policy: { must: { number: 'number', preset: 'key', checksum: 'key' }, may: {} }, candidate: { must: { revision: 'text', checksum: 'key' }, may: {} }, base: 'any', result: { oneOf: ['passes', 'blocked'] },
      reasons: { list: { must: { key: 'key', rule: { oneOf: REASON_RULES }, effect: { oneOf: EFFECTS }, nature: { oneOf: NATURES }, item: 'text', text: 'text', mend: 'text' }, may: { place: PLACE } } },
    },
    may: { validation: VALIDATION },
  },
  checker: { must: { version: 'key', sha256: { like: '^[0-9a-f]{64}$' } }, may: {} },
};

export const CHECKERS_TABLE = String.raw`-- The accounts that an administrator named as checkers, once for the database. By name and number, as a right is. No user reads this table.
create table icd_governed.checkers (
  login name primary key,
  login_id oid not null,
  named_by text not null,
  named_at timestamptz not null default now(),
  reason text not null,
  last_seen timestamptz
);`;

export const EVIDENCE_TABLE = String.raw`-- The report of each check, to the letter. The event of the same number says what it is about, and holds its sum. Rows are only ever added.
create table icd_governed.evidence (
  project_id bigint not null references icd_governed.projects,
  number bigint not null,
  report json not null,
  primary key (project_id, number)
);`;

/** The accounts that may check. */
export const CHECKERS = String.raw`-- Whether an account, by name and number, was named as a checker and is still there.
create function icd_governed.is_checker(who name, who_id oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (select from icd_governed.checkers c join pg_catalog.pg_roles a on a.oid = c.login_id and a.rolname = c.login where c.login = who and c.login_id = who_id)
$$;

-- Who else can take on an account that signs in, and how it came to that: whoever belongs to its role, directly or by way of others, and also
-- who may only give it on. Then two names can stand for one person. Administrators, who can make and change accounts, are not named.
create function icd_governed.takers(who oid) returns table (login name, steps text) language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select a.rolname, array_to_string((icd_governed.way(a.oid, who))[2:], '; ') from pg_catalog.pg_roles a
  where exists (select from pg_catalog.pg_auth_members m where m.roleid = who) and a.rolcanlogin and a.oid <> who and pg_has_role(a.oid, who, 'member')
    and not exists (select from pg_catalog.pg_roles g where (g.rolsuper or g.rolcreaterole) and pg_has_role(a.oid, g.oid, 'member'))
  order by a.rolname
$$;

-- What a checker can do beside checking, in words that begin with "it", or null. Whoever is above the rules is found by above_by().
create function icd_governed.does_more(who name, who_id oid) returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select case when pg_has_role(who_id, to_regrole('icd_members')::oid, 'member') then 'it belongs to icd_members, and so can edit'
    when exists (select from icd_governed.rights r where r.login = who and r.what <> 'check') then 'it has another right in a governed project'
    else (select 'it can take on the account ' || a.rolname from pg_catalog.pg_roles a where a.rolcanlogin and a.oid <> who_id and pg_has_role(who_id, a.oid, 'member') order by a.rolname limit 1) end
$$;

-- For the administrator, once for the database: names an account as a checker, or ends that. Only then can a project manager give it the right to
-- check. To end it also takes that right away in each project. It locks the projects in the order that every act has, and each gets an event.
create function icd_governed.name_checker(who name, named boolean, reason text) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  a pg_catalog.pg_roles;
  bad text;
  g record;
  its_number oid;
begin
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  -- The checker first, while no project is held: to_check() writes to this row, and its transaction can stay open.
  perform from icd_governed.checkers c where c.login = who for update;
  perform from icd_workbench.projects w where w.id in (select s.project_id from icd_governed.projects s) order by w.id for share;
  perform from icd_governed.projects s order by s.project_id for update;
  if who is null or named is null or icd_governed.blank(reason) or length(reason) > ${LIMITS.reason} then raise exception 'Name an account, say whether it is a checker, and give a reason of ${said(LIMITS.reason)} characters. Nothing was changed.'; end if;
  if named then
    select * into a from pg_catalog.pg_roles r where r.rolname = who;
    if a.oid is null or not a.rolcanlogin then raise exception 'There is no account % that can sign in. Nothing was changed.', who; end if;
    bad := coalesce(icd_governed.above_by(a.oid), icd_governed.does_more(a.rolname, a.oid), case when not pg_has_role(a.oid, to_regrole('icd_readers')::oid, 'member') then 'it does not belong to icd_readers' end,
      (select format('%s can take it on (%s)', t.login, t.steps) from icd_governed.takers(a.oid) t limit 1));
    if bad is not null then raise exception 'The account % cannot be a checker, which reads and does nothing else: %. Nothing was changed.', who, bad; end if;
    its_number := a.oid;
    insert into icd_governed.checkers as c (login, login_id, named_by, reason) values (who, a.oid, session_user, name_checker.reason)
      on conflict (login) do update set last_seen = case when c.login_id = excluded.login_id then c.last_seen end, login_id = excluded.login_id, named_by = excluded.named_by, named_at = excluded.named_at, reason = excluded.reason;
  else
    delete from icd_governed.checkers c where c.login = who returning c.login_id into its_number;
    if not found then raise exception 'The account % is not named as a checker. Nothing was changed.', who; end if;
  end if;
  for g in select s.project_id from icd_governed.projects s order by s.project_id loop
    if not named then
      delete from icd_governed.rights r where r.project_id = g.project_id and r.login = who and r.what = 'check';
      if found then
        perform icd_governed.take(g.project_id);
        perform icd_governed.record(g.project_id, 'right', json_build_object('to', who, 'toId', its_number::bigint, 'right', 'check', 'role', '', 'given', false, 'reason', reason));
      end if;
    end if;
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'checker', json_build_object('to', who, 'toId', its_number::bigint, 'given', named, 'reason', reason));
  end loop;
end $$;`;

/** Which evidence there is, and what is said where none fits. */
export const FITTING = String.raw`-- The last release, which the coverage is held against, as the program reads it. No row before the first one.
create function icd_governed.last_release(p bigint) returns table (label text, sum text) language sql stable set search_path = pg_catalog, pg_temp as $$
  select b.record, coalesce(b.data ->> 'checksum', '') from icd_workbench.baselines b
  where b.project_id = p and (b.record, b.copy) = (select x.record, x.copy from icd_workbench.baselines x where x.project_id = p order by x.position, x.record collate "C", x.copy limit 1)
$$;

-- Each check that was recorded: whether it is about the project as it is now, and whether it counts. For that its account has the right to check,
-- is named as a checker, and neither was given, taken or said anew since. What an account said before that does not come back with the right.
create function icd_governed.checks(p bigint) returns table (number bigint, data json, fits boolean, counts boolean) language sql stable set search_path = pg_catalog, pg_temp as $$
  select e.number, e.data, f.fits, f.fits and icd_governed.holds(p, e.login::name, (e.data ->> 'loginId')::oid, 'check') and icd_governed.is_checker(e.login::name, (e.data ->> 'loginId')::oid)
    and not exists (select from icd_governed.events r where r.project_id = p and r.number > e.number and (r.action = 'checker' or r.action = 'right' and r.data ->> 'right' = 'check') and (r.data ->> 'to' = e.login or r.data ->> 'toId' = e.data ->> 'loginId'))
  from icd_governed.projects s left join lateral icd_governed.last_release(p) l on true join icd_governed.events e on e.project_id = s.project_id and e.action = 'check'
    cross join lateral (select ((e.data ->> 'commit')::integer = s.commit_no and e.data ->> 'checksum' = s.checksum and (e.data ->> 'decisions')::integer = s.decisions_no
      and (e.data ->> 'policy')::integer = s.policy_no and e.data ->> 'policySum' = s.policy_sum
      and e.data -> 'base' ->> 'label' is not distinct from l.label and e.data -> 'base' ->> 'checksum' is not distinct from l.sum) is true) f (fits)
  where s.project_id = p
$$;

-- The newest check of the project as it is now, whoever made it, by the number of its event. It need not have passed. Null where it does not
-- count: then a new check is needed, and no older one takes its place.
create function icd_governed.fitting_evidence(p bigint) returns bigint language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select x.number from (select c.number, c.counts from icd_governed.checks(p) c where c.fits order by c.number desc limit 1) x where x.counts and icd_governed.may(p, 'read')
$$;

-- What blocks in a report, as "2 things that block a release: a, b", with the first three by name. Null where nothing does.
create function icd_governed.blocking(report json) returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select format('%s: %s%s', case count(*) when 1 then '1 thing that blocks a release' else count(*) || ' things that block a release' end,
    string_agg(left(coalesce(nullif(r ->> 'item', ''), r ->> 'key'), ${LIMITS.name}), ', ' order by n) filter (where n <= 3), case when count(*) > 3 then format(' and %s more', count(*) - 3) else '' end)
  from (select r, row_number() over (order by place) as n from json_array_elements(report -> 'reasons') with ordinality q (r, place) where r ->> 'effect' = 'blocks') b having count(*) > 0
$$;

-- Why the second check does not let a project be released. Null where it does, and where the release policy asks for none.
create function icd_governed.recheck_says(p bigint) returns text language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  c record;
  seen timestamptz;
begin
  select * into s from icd_governed.projects x where x.project_id = p;
  if json_typeof(s.release_policy -> 'recheck') is distinct from 'object' then return null; end if;
  select x.data, v.report into c from icd_governed.checks(p) x left join icd_governed.evidence v on v.project_id = p and v.number = x.number where x.number = icd_governed.fitting_evidence(p);
  if found then
    if (c.data ->> 'passed')::boolean then return null; end if;
    return format('The independent check of %s found %s.', s.revision, icd_governed.blocking(c.report));
  end if;
  select e.login::name as login, (x.data ->> 'loginId')::oid as id into c from icd_governed.checks(p) x join icd_governed.events e on e.project_id = p and e.number = x.number where x.fits order by x.number desc limit 1;
  if found then
    return case when icd_governed.holds(p, c.login, c.id, 'check') and icd_governed.is_checker(c.login, c.id) then
      format('The account that checked %s was named as a checker, or given the right to check, anew since. Run the check again: icd-checker --project "%s".', s.revision, (select w.name from icd_workbench.projects w where w.id = p))
      else format('The account that checked %s may not do so any more. Run the check with another one.', s.revision) end;
  end if;
  select x.data into c from icd_governed.checks(p) x order by x.number desc limit 1;
  if found then
    return format('The last independent check was of %s. %s changed since.', c.data ->> 'revision', case
      when (c.data ->> 'commit')::integer <> s.commit_no or c.data ->> 'checksum' <> s.checksum then 'The design'
      when (c.data ->> 'policy')::integer <> s.policy_no or c.data ->> 'policySum' <> s.policy_sum then 'The policy'
      when (c.data ->> 'decisions')::integer <> s.decisions_no then 'The accepted warnings' else 'The last release' end);
  end if;
  select max(k.last_seen) into seen from icd_governed.checkers k join icd_governed.rights r on r.login = k.login and r.login_id = k.login_id where r.project_id = p and r.what = 'check';
  return format('%s has not been checked independently. ', s.revision) || case when seen is null then 'The checker has never been here. Ask the administrator of the database.'
    else format('The checker was last seen on %s. Run it again: icd-checker --project "%s".', to_char(seen at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"'), (select w.name from icd_workbench.projects w where w.id = p)) end;
end $$;`;

/** Whether a report, or what the workbench found, is about the project as it is now. */
export const REPORT_ERROR = String.raw`-- Whether what the checks found counts an error. One always blocks a release.
create function icd_governed.counts_errors(found json) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(case when json_typeof(found -> 'errors') = 'number' then (found ->> 'errors')::numeric > 0 end, false)
$$;
-- Why a report cannot be taken for a project as it is now, or null. Whether it is right is not looked into: the server cannot run the checks.
create function icd_governed.report_error(p bigint, report json) returns text language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  l record;
begin
  if report is null or json_typeof(report) = 'null' then return 'Say what the checks found by the release policy of this project.'; end if;
  if length(report::text) > ${REPORT_LENGTH} then return 'A report can have ${said(REPORT_LENGTH)} characters.'; end if;
  if not icd_governed.readable(report, icd_governed.shapes() -> 'reports' -> 'report') then return 'The report is not one that ICD Workbench can read.'; end if;
  select * into s from icd_governed.projects x where x.project_id = p;
  select x.label, x.sum into l from (select 1) o left join icd_governed.last_release(p) x on true;
  return case
    when report -> 'candidate' ->> 'checksum' is distinct from s.checksum or report -> 'candidate' ->> 'revision' is distinct from s.revision then 'The report is about another design.'
    when (report -> 'policy' ->> 'number')::numeric is distinct from s.policy_no or report -> 'policy' ->> 'checksum' is distinct from s.policy_sum or report -> 'policy' ->> 'preset' is distinct from s.release_policy ->> 'preset' then 'The report goes by another release policy.'
    when json_typeof(report -> 'base') is distinct from case when l.label is null then 'null' else 'object' end or report -> 'base' ->> 'label' is distinct from l.label or report -> 'base' ->> 'checksum' is distinct from l.sum then 'The report was held against another last release.'
    when (report ->> 'result' = 'blocked') <> (icd_governed.blocking(report) is not null) then 'The report has another result than its reasons give.'
    when icd_governed.counts_errors(report -> 'validation') and icd_governed.blocking(report) is null then 'The report counts errors, and names nothing that blocks a release.' end;
end $$;`;

/** What a checker calls. */
export const TO_CHECK = String.raw`-- For a checker: the projects that ask for its check, with the number of the check that counts there, if there is one. It notes the time, also where
-- there is nothing to do. It takes no lock on a project, and does not wait where an administrator is at work on the same checker.
create function icd_governed.to_check() returns json language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if system_user is null or not icd_governed.is_checker(session_user, (select r.oid from pg_catalog.pg_roles r where r.rolname = session_user)) then return json_build_object('ok', false, 'why', 'This account is not a checker.'); end if;
  update icd_governed.checkers c set last_seen = clock_timestamp() where c.login in (select x.login from icd_governed.checkers x where x.login = session_user for update skip locked);
  return json_build_object('ok', true, 'projects', (select coalesce(json_agg(json_build_object('project', s.project_id, 'name', w.name, 'commit', s.commit_no, 'revision', s.revision, 'checksum', s.checksum, 'policy', s.policy_no, 'decisions', s.decisions_no,
      'recheck', s.release_policy -> 'recheck', 'evidence', icd_governed.fitting_evidence(s.project_id)) order by s.project_id), '[]')
    from icd_governed.projects s join icd_workbench.projects w on w.id = s.project_id where icd_governed.may(s.project_id, 'check') and json_typeof(s.release_policy -> 'recheck') = 'object'));
end $$;`;

export const RECORD_CHECK = String.raw`-- Records what a checker found, passed or not. The same report for the same state gives back the number of the one that is there.
create function icd_governed.record_check(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, seen_decisions integer, checker json, report json) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  asked json;
  wrong text;
  why text;
  content json;
  results json;
  seal text;
  passed boolean;
  its_number bigint;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'check') then return icd_governed.refused_act(p, 'check', 'This account may not record a check.'); end if;
  begin
    s := icd_governed.enter(p);
    wrong := (select string_agg(x, ' ') from icd_governed.problems(p) x);
    asked := s.release_policy -> 'recheck';
    select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
    why := case
      when s.project_id is null or not icd_governed.may(p, 'check') then 'This account may not record a check.'
      when wrong is not null then 'The database is not set up safely: ' || wrong
      when not icd_governed.is_checker(session_user, (select r.oid from pg_catalog.pg_roles r where r.rolname = session_user)) then 'This account may not record a check.'
      when json_typeof(asked) is distinct from 'object' then 'The release policy of this project asks for no independent check.'
      when length(checker::text) > ${LIMITS.reason} or not icd_governed.readable(checker, icd_governed.shapes() -> 'reports' -> 'checker') then 'Say which checker this is, with its "version" and its "sha256".'
      when checker ->> 'version' <> asked ->> 'version' then format('This project asks for checker %s, and this is %s.', asked ->> 'version', checker ->> 'version')
      when checker ->> 'sha256' <> asked ->> 'sha256' then format('This project asks for checker %s with the SHA-256 %s, and this one has %s.', asked ->> 'version', asked ->> 'sha256', checker ->> 'sha256')
      when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was checked.'
      when seen_policy is distinct from s.policy_no then 'The rules changed.'
      when seen_decisions is distinct from s.decisions_no then 'The accepted warnings changed.'
      when icd_governed.checksum(content) is distinct from s.checksum then 'The committed design was changed without a commit.'
    end;
    why := coalesce(why, icd_governed.report_error(p, report));
    if why is not null then perform icd_governed.refuse(why); end if;
    -- A release takes these from here, so they are held to what a release takes.
    results := report -> 'validation';
    why := case
      when results is null then 'The report does not say what the checks found, in "validation".'
      when length((results::jsonb - 'decisions')::text) > ${LIMITS.record} or (select count(*) > count(distinct x ->> 'finding') from json_array_elements(coalesce(results -> 'decisions', '[]')) x) then 'What the checks found is longer than a release takes.'
      when exists (select from json_array_elements(coalesce(results -> 'decisions', '[]')) x where not exists (select from icd_workbench.dispositions d where d.project_id = p and d.record = x ->> 'finding' and d.copy = 0)) then 'What the checks found names a warning that nobody accepted.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    passed := icd_governed.blocking(report) is null;
    seal := icd_governed.sum_of(report::text);
    its_number := (select c.number from icd_governed.checks(p) c where c.number = icd_governed.fitting_evidence(p) and c.data ->> 'seal' = seal);
    if its_number is not null then raise exception using errcode = '${THERE}', message = its_number::text; end if;
    its_number := icd_governed.record(p, 'check', json_build_object('commit', s.commit_no, 'revision', s.revision, 'checksum', s.checksum, 'policy', s.policy_no, 'policySum', s.policy_sum, 'decisions', s.decisions_no,
      'base', (select json_build_object('label', l.label, 'checksum', l.sum) from icd_governed.last_release(p) l), 'checker', json_build_object('version', checker -> 'version', 'sha256', checker -> 'sha256'), 'passed', passed, 'seal', seal));
    insert into icd_governed.evidence (project_id, number, report) values (p, its_number, report);
    return json_build_object('ok', true, 'event', its_number, 'passed', passed);
  exception
    when sqlstate '${THERE}' then return json_build_object('ok', true, 'event', sqlerrm::bigint, 'passed', passed);
    when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'check', sqlerrm);
  end;
end $$;`;

/** For release(): what the checks found comes from the report where a second check is asked for, and otherwise from the caller. */
export const RELEASE_4 = {
  takes: ', evaluation json default null',
  is: `  says text;
  same text;
  checked bigint;
  report json;
  more json;
`,
  first: `    if json_typeof(s.release_policy -> 'recheck') = 'object' then
      says := icd_governed.recheck_says(p);
      if says is null then
        checked := icd_governed.fitting_evidence(p);
        select v.report into report from icd_governed.evidence v where v.project_id = p and v.number = checked;
        validation := report -> 'validation';
      end if;
    elsif s.release_policy is not null then
      report := evaluation;
      says := coalesce(icd_governed.report_error(p, report), format('By the release policy %s has ', s.revision) || icd_governed.blocking(report) || '.',
        case when icd_governed.counts_errors(validation) then 'What the checks found counts errors, and an error always blocks a release.' end);
    end if;
    -- The same approvals are for the same commit, rules and accepted warnings.
    if s.release_policy is not null and missing is null then
      select e.data ->> 'label' into same from icd_governed.events e where e.project_id = p and e.action = 'release' and e.number = (select max(x.number) from icd_governed.events x where x.project_id = p and x.action = 'release')
        and array(select a::bigint from json_array_elements_text(e.data -> 'approvals') a order by 1) = array(select c.number from icd_governed.counting(p) c order by 1);
    end if;
`,
  says: `      when same is not null then format('Nothing has changed since the last release, %s.', same)
      when says is not null then says\n`,
  // Without a release policy a release, and its event, are what they were.
  body: `    if s.release_policy is not null then
      more := json_build_object('policy', json_build_object('number', s.policy_no, 'checksum', s.policy_sum, 'effective', icd_governed.effective_policy(s.release_policy, s.required, s.self_approval)),
        'evaluation', (select json_object_agg(key, value order by place) from json_each(report) with ordinality v (key, value, place) where key <> 'validation'),
        'checked', (select json_build_object('name', e.login, 'date', e.at, 'version', e.data -> 'checker' ->> 'version', 'sha256', e.data -> 'checker' ->> 'sha256', 'event', e.number) from icd_governed.events e where e.project_id = p and e.number = checked));
      body := icd_governed.joined(body, more);
      more := json_build_object('policySum', s.policy_sum, 'check', checked);
    end if;
`,
  event: ['icd_governed.joined(', ', more)'],
};

/** Who sees which row of the tables of form 4: a report whoever may read the project, and the names of the checkers nobody. */
export const ROWS_4 = {
  rows: `    elsif t.name = 'checkers' then
      execute format('create policy seen on %s.%I for select using (false)', t.s, t.name);
      continue;\n`,
  keep: `  create or replace trigger keep before update or delete on icd_governed.evidence for each row execute function icd_governed.keep();
  create or replace trigger keep_all before truncate on icd_governed.evidence for each statement execute function icd_governed.keep();\n`,
  last: NEEDS_LAST,
};
/** From form 5 on a project also says that it holds software as blocks. */
export const ROWS_5 = { ...ROWS_4, last: NEEDS_LAST_5 };

/** Lines of faults(): who else can take on an account with a right in this project. */
const TAKEN_ON = `    union all select format('%s can take on the account %s, which has a right here (%s). So two names can stand for one person. An administrator of the database takes that away.', t.login, x.login, t.steps)
      from (select distinct r.login, a.oid from icd_governed.rights r join pg_catalog.pg_roles a on a.rolname = r.login and a.oid = r.login_id where r.project_id = p) x cross join lateral icd_governed.takers(x.oid) t
`;
/** And what a checker of this project could do beside checking. */
const HERE = `from icd_governed.rights r join pg_catalog.pg_roles a on a.rolname = r.login and a.oid = r.login_id where r.project_id = p and r.what = 'check'`;
export const CHECKER_FAULTS = `    union all select format('%s may check here, and is not named as a checker of this database. An administrator of the database names it: select icd_governed.name_checker(%L, true, ''why''); Or a project manager takes that right away.', r.login, r.login)
      ${HERE} and not icd_governed.is_checker(r.login, r.login_id)
    union all select format('%s checks here, and a checker can do nothing else: %s. An administrator of the database, or a project manager, takes that away.', x.login, x.why)
      from (select r.login, icd_governed.does_more(r.login, r.login_id) as why ${HERE}) x where x.why is not null
${TAKEN_ON}`;

/** Lines of verify(): the release policy and the reports. */
export const VERIFY_4 = `
  union all select 'What the project shows as its release policy is not the one that holds.' from icd_governed.projects s left join icd_workbench.project_parts x on x.project_id = p and x.name = 'releasePolicy'
    where s.project_id = p and icd_governed.may(p, 'read') and (x.value::text is distinct from s.release_policy::text or x.name is not null and s.release_policy is null)
  union all select 'The release policy is not the one that was last set.' from icd_governed.projects s where s.project_id = p and exists (select from mine)
    and (s.release_policy::text is distinct from (select data ->> 'releasePolicy' from mine where action in ('policy', 'governed') order by number desc limit 1)
      or s.policy_sum is distinct from icd_governed.checksum(icd_governed.effective_policy(s.release_policy, s.required, s.self_approval)))
  union all select format('The report of event %s was changed or removed.', c.number) from mine c left join icd_governed.evidence v on v.project_id = p and v.number = c.number
    where c.action = 'check' and (v.report is null or icd_governed.sum_of(v.report::text) is distinct from c.data ->> 'seal')
  union all select format('The report %s was added without an event.', v.number) from icd_governed.evidence v where v.project_id = p and icd_governed.may(p, 'read') and not exists (select from mine where number = v.number and action = 'check')`;

/** What standing() says beside the rest. */
export const STANDING_4 = `    'revision', s.revision, 'releasePolicy', s.release_policy, 'policySum', s.policy_sum,
    -- Null where no second check is asked for. "says" is what a release waits for, and null once a check that counts has passed.
    'recheck', case when json_typeof(s.release_policy -> 'recheck') = 'object' then json_build_object('says', icd_governed.recheck_says(s.project_id), 'evidence', icd_governed.fitting_evidence(s.project_id),
      'checkers', (select coalesce(json_agg(json_build_object('account', k.login, 'seen', to_char(k.last_seen at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) order by k.login), '[]') from icd_governed.checkers k join icd_governed.rights r on r.login = k.login and r.login_id = k.login_id where r.project_id = s.project_id and r.what = 'check'),
      'last', (select json_build_object('event', e.number, 'name', e.login, 'date', e.at, 'revision', e.data ->> 'revision', 'passed', e.data -> 'passed', 'checker', e.data -> 'checker') from icd_governed.events e where e.project_id = s.project_id and e.action = 'check' order by e.number desc limit 1)) end,
`;
