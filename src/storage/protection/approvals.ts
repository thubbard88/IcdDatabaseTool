import { deepText, LIMITS, said } from '../../core/stored/acts';
import { FORM } from '../../core/stored/names';
import { REFUSED } from './common';

/**
 * When does an approval count, and when may something be released? Who is an author, which approvals count now, and the acts that give an
 * approval, take it back, and release.
 */

/** Whether an account wrote any of what would be released. */
export const AUTHORS = String.raw`-- Whether a login wrote any of what the next release would add, the newest commit in any case.
create function icd_governed.is_author(p bigint, who oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from icd_governed.events e, icd_governed.projects s
    where e.project_id = p and s.project_id = p and e.action = 'commit'
      and ((e.data ->> 'commit')::integer = s.commit_no
        or (e.data ->> 'commit')::integer > coalesce((select max((r.data ->> 'commit')::integer) from icd_governed.events r where r.project_id = p and r.action = 'release'), 0))
      -- By its number, as it may have another name now, and by its name, as somebody may have made the account anew.
      and exists (select from json_array_elements(e.data -> 'authors') x where (x ->> 'loginId')::bigint = who::bigint or x ->> 'login' = (select a.rolname::text from pg_catalog.pg_roles a where a.oid = who)))
$$;`;

/** The approvals that count now. */
export const COUNTING = String.raw`-- The approvals that count now.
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
$$;`;

/** Approves the committed design. */
export const APPROVE = String.raw`create function icd_governed.approve(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, seen_decisions integer, as_role text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  wrong text;
  why text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'review', as_role) then return icd_governed.refused_act(p, 'approve', 'This account may not give this approval.'); end if;
  begin
    s := icd_governed.enter(p);
    wrong := (select string_agg(x, ' ') from icd_governed.problems(p) x);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'review', as_role) then 'This account may not give this approval.'
      when wrong is not null then 'The database is not set up safely: ' || wrong
      when as_role is null or as_role <> all (s.required) then 'This approval is not asked for.'
      when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was reviewed.'
      when seen_policy is distinct from s.policy_no then 'The rules for approvals changed.'
      when seen_decisions is distinct from s.decisions_no then 'The accepted warnings changed.'
      when not s.self_approval and icd_governed.is_author(p, (select oid from pg_catalog.pg_roles where rolname = session_user)) then 'Nobody approves their own work in this project.'
      when exists (select from icd_governed.counting(p) c where c.role = as_role) then 'This approval was given already.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'approve', json_build_object('role', as_role, 'commit', s.commit_no, 'revision', s.revision,
      'checksum', s.checksum, 'policy', s.policy_no, 'decisions', s.decisions_no)));
  exception when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'approve', sqlerrm);
  end;
end $$;`;

/** Takes an approval back. */
export const REVOKE = String.raw`-- By whoever gave it, or by a manager.
create function icd_governed.revoke_approval(p bigint, approval bigint, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  given icd_governed.events;
  why text;
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  -- An event never changes, so it is the same after the lock.
  select * into given from icd_governed.events e where e.project_id = p and e.number = approval and e.action = 'approve';
  if not (icd_governed.may(p, 'manage') or coalesce(given.login = session_user and icd_governed.may(p, 'review', given.data ->> 'role'), false)) then
    return icd_governed.refused_act(p, 'revoke', 'This account may not revoke this approval.');
  end if;
  begin
    s := icd_governed.enter(p);
    why := case
      when s.project_id is null or not (icd_governed.may(p, 'manage') or coalesce(given.login = session_user and icd_governed.may(p, 'review', given.data ->> 'role'), false)) then 'This account may not revoke this approval.'
      when given.number is null then 'There is no such approval.'
      when icd_governed.blank(reason) then 'Give a reason.'
      when length(reason) > ${LIMITS.reason} then 'A reason can have ${said(LIMITS.reason)} characters.'
      when exists (select from icd_governed.events r where r.project_id = p and r.action = 'revoke' and (r.data ->> 'approval')::bigint = approval) then 'It is revoked already.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'revoke', json_build_object('approval', approval, 'reason', reason)));
  exception when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'revoke', sqlerrm);
  end;
end $$;`;

/** Releases what is committed. */
export const RELEASE = (by = { takes: '', is: '', first: '', says: '', body: '', event: ['', ''] }) => String.raw`-- The content comes from the database and not from the caller. What the checks found is what the caller says: the server cannot run them.
create function icd_governed.release(p bigint, seen_commit integer, seen_checksum text, seen_policy integer, release_label text, validation json, generator text, next_label text default null${by.takes}) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  wrong text;
  why text;
  missing text;
  content json;
  body json;
${by.is}begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'release') then return icd_governed.refused_act(p, 'release', 'This account may not release.'); end if;
  begin
    s := icd_governed.enter(p);
    wrong := (select string_agg(x, ' ') from icd_governed.problems(p) x);
    release_label := btrim(release_label);
    select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
    select string_agg(r, ', ') into missing from unnest(s.required) r where r not in (select c.role from icd_governed.counting(p) c);
${by.first}    why := case
      when s.project_id is null or not icd_governed.may(p, 'release') then 'This account may not release.'
      when wrong is not null then 'The database is not set up safely: ' || wrong
      when seen_commit is distinct from s.commit_no or seen_checksum is distinct from s.checksum then 'The committed design is not the one that was looked at.'
      when seen_policy is distinct from s.policy_no then 'The rules for approvals changed.'
      when missing is not null then 'These approvals are missing: ' || missing || '.'
${by.says}      when greatest(length(release_label), length(next_label)) > ${LIMITS.name} then 'The label of a release can have ${said(LIMITS.name)} characters.'
      when not icd_governed.visible(release_label) then 'Give the release a label, without characters that cannot be seen.'
      when icd_governed.too_deep(validation) then '${deepText('What the checks found')}'
      when not icd_governed.readable(validation, icd_governed.shapes() -> 'validation') or generator is null then 'Say what the checks found, and which program made the release.'
      when length(generator) > ${LIMITS.name} or length((validation::jsonb - 'decisions')::text) > ${LIMITS.record}
        or (select count(*) > count(distinct x ->> 'finding') from json_array_elements(coalesce(validation -> 'decisions', '[]')) x) then 'What the checks found is longer than a release takes.'
      when exists (select from json_array_elements(coalesce(validation -> 'decisions', '[]')) x where not exists (select from icd_workbench.dispositions d where d.project_id = p and d.record = x ->> 'finding' and d.copy = 0)) then 'What the checks found names a warning that nobody accepted.'
      when exists (select from icd_workbench.baselines b where b.project_id = p and icd_governed.look(b.record) = icd_governed.look(release_label)) then 'This label was used before.'
      when icd_governed.checksum(content) is distinct from s.checksum then 'The committed design was changed without a commit.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    -- The accepted warnings as they are recorded, with who accepted them, and not as the caller has them.
    select json_object_agg(key, case when key = 'decisions' then (select coalesce(json_agg(d.data order by x.n), '[]') from json_array_elements(validation -> 'decisions') with ordinality x (value, n)
        join icd_workbench.dispositions d on d.project_id = p and d.record = x.value ->> 'finding' and d.copy = 0) else value end order by place) into validation from json_each(validation) with ordinality v (key, value, place);
    select row_to_json(x) into body from (select release_label as label, ${FORM} as format, 'Released' as state, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as date,
      release_label || '-' || s.revision || '-' || left(s.checksum, 12) as id, s.revision as revision, session_user as actor, s.checksum as checksum, release.generator as generator, release.validation as validation,
      json_build_object('given', (select json_agg(json_build_object('role', c.role, 'name', c.data ->> 'login', 'date', c.data ->> 'at', 'revision', s.revision, 'checksum', s.checksum, 'event', c.number)) from icd_governed.counting(p) c), 'missing', '[]'::json) as approvals,
      content as snapshot) x;
${by.body}    insert into icd_workbench.baselines (project_id, record, position, data) select p, release_label, coalesce(min(position), 0) - 1, body from icd_workbench.baselines where project_id = p;
    perform icd_governed.put_part(p, 'baseline', to_json(release_label));
    perform icd_governed.put_part(p, 'baselineLabel', to_json('Baseline ' || release_label || ' + working copy'));
    if next_label <> '' then perform icd_governed.put_part(p, 'nextRelease', to_json(next_label)); end if;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'release', ${by.event[0]}json_build_object('label', release_label, 'commit', s.commit_no, 'revision', s.revision, 'checksum', s.checksum,
      'policy', s.policy_no, 'decisions', s.decisions_no, 'approvals', (select json_agg(c.number) from icd_governed.counting(p) c), 'seal', icd_governed.sum_of(body::text))${by.event[1]}));
  exception when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'release', sqlerrm);
  end;
end $$;`;
