import { deepText, LIMITS, said } from '../../core/stored/acts';
import { FORM } from '../../core/stored/names';
import { REFUSED, type Verb } from './common';
import { NAMES_IN, NEEDS_ALSO, NEEDS_ALSO_5 } from './needs';

/**
 * How does a project stand, and what moves it on? Every act looks at the right, locks the project with enter(), looks at the right again
 * and at everything else, adds a record, and gives an answer. Here are the lock, a commit, an accepted warning, and the way a project
 * becomes governed. Approvals and releases are in approvals.ts, rules and rights in rolesAndRights.ts.
 */

/** How each governed project stands. */
export const PROJECTS_TABLE = String.raw`-- One row for each governed project: how it stands now. The events say how it came to that.
create table icd_governed.projects (
  project_id bigint primary key references icd_workbench.projects (id) on delete restrict,
  events bigint not null default 0,
  last_sum text not null default '',
  commit_no integer not null default 1,
  revision text not null,
  checksum text not null,
  policy_no integer not null default 1,
  required text[] not null check (cardinality(required) > 0 and array_position(required, null) is null and array_position(required, '') is null),
  self_approval boolean not null,
  decisions_no integer not null default 1
);`;

/** The lock on a project, which every act begins with. */
export const TAKE = (verb: Verb) => String.raw`-- What the functions below share. Nobody but they may use these ---------------------------------

-- Locks the project. Every action changes this row, so one that began before another ended is turned away and starts over.
-- The row of the workbench comes first, as a save has it already when it gets here.
${verb} function icd_governed.take(p bigint) returns icd_governed.projects language sql set search_path = pg_catalog, pg_temp as $$
  select from icd_workbench.projects where id = p for share;
  update icd_governed.projects set events = events + 1 where project_id = p returning *
$$;
-- Only for an account with a right in the project: nobody else holds it up, or adds to its events.
${verb} function icd_governed.enter(p bigint) returns icd_governed.projects language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
begin
  if icd_governed.may(p, 'read') then select * into s from icd_governed.take(p); end if;
  return s;
end $$;`;

/** Writes a part of a project that is closed to everybody else. */
export const PUT_PART = String.raw`create function icd_governed.put_part(p bigint, part text, v json) returns void language sql set search_path = pg_catalog, pg_temp as $$
  insert into icd_workbench.project_parts (project_id, name, kind, value) values (p, part, 'value', v)
  on conflict (project_id, name) do update set kind = 'value', value = excluded.value
$$;`;

/** What stands before commit() in form 1. */
export const COMMIT_IS = String.raw`-- What people do ---------------------------------------------------------------------------------
-- Each looks at the right first, before it locks the project, and once more when it has it: the right can have gone while it waited.
-- What it takes is limited in size, as it stays for good. The limits are far from what people write (src/storage/acts.ts).
`;
/** From form 3 on a commit waits for an edit that nobody is noted for: it would hold work of somebody who is not among its authors. */
export const COMMIT_WAITS = `      when icd_governed.unnoted(p) then 'The project holds edits that nobody is noted for. An administrator of the database settles that first. The page "Protection, rights and events" says how.'\n`;
/** From form 4 on a number is written as the program writes it. The sum is over the text, so with another spelling the program would find another one. */
export const SPELLED = String.raw`-- The first number in a value that is not written as the workbench writes it, such as 2.0 for 2, or null. What stands between quotes is left out.
create function icd_governed.misspelled(v json) returns text language sql immutable set search_path = pg_catalog, pg_temp set extra_float_digits = 1 as $$
  with whole as materialized (select v::text as t),
  -- Only what could be another spelling: with an exponent, a zero at the end, as -0, very small, or longer than 15 digits.
  written as (select distinct m[1] as w from whole, regexp_matches(t, '(?:^|[,:[])\s*(-0|-?[0-9.]+[Ee][-+0-9]+|-?[0-9]+\.[0-9]*0|-?0\.000000[0-9]+|-?[0-9][0-9.]{15,})(?=[]},\s]|$)', 'g') m),
  -- What is so small that it would be read as 0 has no other way to be written.
  read as (select w, case when w::numeric = 0 or abs(w::numeric) >= 4.94065645841246e-324 then w::float8 end as f from written),
  -- Without an exponent between 1e-6 and 1e21, and with one beyond that, without a zero in front of it.
  meant as (select w, case when f = 0 then '0' when abs(f) >= 1e-6 and abs(f) < 1e21 then f::text::numeric::text else replace(f::text, 'e-0', 'e-') end as m,
    case when abs(f) >= 1e21 then '^-?[1-9](\.[0-9]*[1-9])?e\+[1-9][0-9]*$' when abs(f) < 1e-6 and f <> 0 then '^-?[1-9](\.[0-9]*[1-9])?e-[1-9][0-9]*$' else '^-?(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$' end as form from read),
  -- Halfway between two numbers the program can do with fewer digits than the server.
  other as materialized (select w from meant where w is distinct from m and not coalesce(w ~ form and length(regexp_replace(regexp_replace(w, 'e.*|[-.]', '', 'g'), '^0+|0+$', '', 'g')) < length(regexp_replace(regexp_replace(m, 'e.*|[-.]', '', 'g'), '^0+|0+$', '', 'g')), false))
  -- Taking out what stands between quotes takes the longest, so that is done only where such a number was found.
  select w from other where w = any ((select array(select m[1] from whole, regexp_matches(regexp_replace(t, '"(?:[^"\\]|\\.)*"', '""', 'g'), '-?[0-9][-+.0-9Ee]*', 'g') m))::text[])
  order by w limit 1
$$;`;
export const COMMIT_SPELLED = `      when icd_governed.misspelled(content) is not null then format('The design holds the number %s. ICD Workbench writes it in another way, and would find another checksum.', left(icd_governed.misspelled(content), 40))\n`;

/** From form 5 on software is in the order in which the program keeps it. */
export const COMMIT_ORDERED = `      when icd_governed.unordered(content::jsonb) then 'The design holds software as blocks in another order than ICD Workbench writes, or an empty list of it. ICD Workbench would find another checksum.'\n`;

/** Commits a design. */
export const COMMIT = (verb: Verb, waits = '', notes = { is: '', first: '', then: '' }, asks = '') => String.raw`${verb} function icd_governed.commit(p bigint, made_on integer, history_record json, content json) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  why text;
  now_sum text;
  was json;
  who json;
${notes.is}  shape jsonb := icd_governed.shapes() -> 'parts' -> 'history' -> 'list';
begin
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'edit') then return icd_governed.refused_act(p, 'commit', 'This account may not edit.'); end if;
  begin
    s := icd_governed.enter(p);
    select value into was from icd_workbench.project_parts where project_id = p and name = 'committed';
    why := case
      when s.project_id is null or not icd_governed.may(p, 'edit') then 'This account may not edit.'
      when made_on is distinct from s.commit_no then 'Someone else committed first.'
${waits}      when length(content::text) > ${LIMITS.design} then 'The design is larger than a governed project takes.'
      when length(history_record ->> 'message') > ${LIMITS.message} then 'The message of a commit can have ${said(LIMITS.message)} characters.'
      when greatest(length(history_record ->> 'id'), length(history_record ->> 'rev')) > ${LIMITS.name} then 'The ID and the label of a commit can have ${said(LIMITS.name)} characters.'
      when history_record ->> 'rev' <> '' and not icd_governed.visible(history_record ->> 'rev') or history_record ->> 'id' <> '' and not icd_governed.visible(history_record ->> 'id') then 'The ID and the label of a commit cannot hold characters that cannot be seen.'
      when icd_governed.too_deep(content) or icd_governed.too_deep(history_record) then '${deepText('Something in the commit')}'
      when length(history_record::text) > ${LIMITS.changes} + ${LIMITS.changesTimes} * (length(content::text) + length(was::text)) then 'The commit says far more about its changes than the design holds.'
      when not icd_governed.is_design(content) then 'There is no design to commit.'
      when not icd_governed.readable(history_record, shape) or coalesce(history_record ->> 'id', '') = '' or json_typeof(history_record -> 'format') is distinct from 'number' or (history_record ->> 'format')::numeric <> ${FORM} then 'The commit is not one that ICD Workbench can read. It needs an ID, a label, a message and the form ${FORM}.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    now_sum := icd_governed.checksum(content);
    why := case
      when history_record ->> 'design' is distinct from now_sum then 'The commit names another checksum than the design has.'
      -- Whether the list is right is not worked out here. The workbench does that, and warns.
      when history_record -> 'changes' is null or json_array_length(history_record -> 'changes') = 0 and now_sum <> s.checksum then 'The commit does not say what it changed.'
      when exists (select from icd_workbench.history h where h.project_id = p and h.record = history_record ->> 'id') then 'There is a commit with this ID.'
${asks}    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    history_record := icd_governed.signed(history_record, 'author', 'date');
    insert into icd_workbench.history (project_id, record, position, data)
      select p, history_record ->> 'id', coalesce(min(position), 0) - 1, history_record from icd_workbench.history where project_id = p;
    perform icd_governed.put_part(p, 'committed', content);
    select json_agg(json_build_object('login', login, 'loginId', id) order by id) into who from (select login::text, login_id::bigint as id from icd_governed.contributors where project_id = p
      union select rolname::text, oid::bigint from pg_catalog.pg_roles where rolname = session_user) c;
${notes.first}    -- Whoever wrote something that this commit leaves out is an author of a later one. Nobody can add to them meanwhile: see wrote().
    if exists (select from icd_governed.contributors where project_id = p) and icd_governed.checksum(icd_governed.working(p)) = now_sum then
      delete from icd_governed.contributors where project_id = p;
    end if;
    update icd_governed.projects set commit_no = commit_no + 1, revision = history_record ->> 'rev', checksum = now_sum where project_id = p;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'commit', json_build_object('commit', s.commit_no + 1, 'id', history_record ->> 'id',
      'revision', history_record ->> 'rev', 'before', s.checksum, 'after', now_sum, 'authors', who, ${notes.then}'seal', icd_governed.sum_of(history_record::text))));
  exception when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'commit', sqlerrm);
  end;
end $$;`;

/** Accepts a warning, or takes that back. */
export const DECIDE = String.raw`-- Accepts a warning, or takes that back when "decision" is null.
create function icd_governed.decide(p bigint, about text, decision json, reason text) returns json
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  s icd_governed.projects;
  was json;
  why text;
begin
  if json_typeof(decision) = 'null' then decision := null; end if;
  if not icd_governed.may(p, 'read') then return json_build_object('ok', false, 'why', 'There is no such project for this account.'); end if;
  if not icd_governed.may(p, 'edit') then return icd_governed.refused_act(p, 'decide', 'This account may not edit.'); end if;
  begin
    s := icd_governed.enter(p);
    why := case
      when s.project_id is null or not icd_governed.may(p, 'edit') then 'This account may not edit.'
      when length(reason) > ${LIMITS.reason} then 'A reason can have ${said(LIMITS.reason)} characters.'
      when length(decision::text) > ${LIMITS.record} then 'What is said about the warning is longer than a governed project takes.'
      when decision is not null and length(about) > ${LIMITS.finding} then 'The name of a warning can have ${said(LIMITS.finding)} characters.'
      when icd_governed.too_deep(decision) then '${deepText('What is said about the warning')}'
      when coalesce(about, '') = '' or icd_governed.blank(reason) or decision is not null and (not icd_governed.readable(decision, icd_governed.shapes() -> 'parts' -> 'dispositions' -> 'list') or (decision ->> 'finding') is distinct from about) then 'Say what is decided, and why.'
    end;
    if why is not null then perform icd_governed.refuse(why); end if;
    if decision is not null then decision := icd_governed.signed(decision, 'reviewer', 'date'); end if;
    delete from icd_workbench.dispositions d where d.project_id = p and d.record = about returning d.data into was;
    if was is null and decision is null then perform icd_governed.refuse('This warning is not accepted.'); end if;
    if decision is not null then
      insert into icd_workbench.dispositions (project_id, record, position, data) select p, about, coalesce(max(position), 0) + 1, decision from icd_workbench.dispositions where project_id = p;
    end if;
    update icd_governed.projects set decisions_no = decisions_no + 1 where project_id = p;
    return json_build_object('ok', true, 'event', icd_governed.record(p, 'decide', json_build_object('decisions', s.decisions_no + 1, 'about', about, 'before', was, 'after', decision, 'reason', reason)));
  exception when sqlstate '${REFUSED}' then return icd_governed.refused_act(p, 'decide', sqlerrm);
  end;
end $$;`;

/** The end of what govern() says of a manager who cannot be one, with the value for each `%` in it, and what it looks at first. */
const GOVERN_SAYS_1 = { is: '', first: '', above: `.', manager`, rules: '', kept: '', event: ['', ''], last: '' };
/** From form 3 on it says by what the account is above the rules. New projects get higher numbers, and shut() closes up to the highest of a governed one. */
export const GOVERN_SAYS_3 = {
  ...GOVERN_SAYS_1,
  first: `  if p > coalesce(pg_sequence_last_value(pg_get_serial_sequence('icd_workbench.projects', 'id')::regclass), 0) then raise exception 'The number of this project does not come from the server. Make a copy with "ICD Workbench: Copy Project", and govern that one. Nothing was changed.'; end if;\n`,
  above: `%.', manager, coalesce(': ' || icd_governed.above_by(a.oid), '')`,
  last: `  insert into icd_governed.tally (project_id) values (p);\n  update icd_governed.tally set held = icd_governed.tallied(p) where project_id = p;\n`,
};

/** From form 4 on a project can have a release policy already. It holds from the first event on, or the project is not taken. */
export const GOVERN_SAYS_4 = {
  ...GOVERN_SAYS_3,
  is: '  rules json;\n  held json;\n',
  rules: `  if exists (select from icd_governed.checkers c where c.login = manager) then raise exception 'The account % is a checker, and a checker can have no other right. Name another project manager. Nothing was changed.', manager; end if;
  select n into bad from icd_workbench.project_parts x cross join lateral ${NAMES_IN('x.value')} n where x.project_id = p and x.name = 'needs' and icd_governed.has_need(p, n) is null limit 1;
  if bad is not null then raise exception 'The project says that it needs "%", made by a newer version of ICD Workbench. The protection of this database does not know what that is. Nothing was changed.', bad; end if;
  select value into rules from icd_workbench.project_parts where project_id = p and name = 'releasePolicy';
  if json_typeof(rules) = 'null' then rules := null; end if;
  if rules is not null then
    bad := coalesce(icd_governed.policy_error(rules), icd_governed.policy_refused(rules));
    if bad is not null then raise exception '% Change the release policy of the project first. Nothing was changed.', bad; end if;
    rules := icd_governed.policy_record(rules, 1);
  end if;
`,
  kept: `  if rules is null then delete from icd_workbench.project_parts where project_id = p and name = 'releasePolicy'; else perform icd_governed.hold_policy(p, rules); end if;
${NEEDS_ALSO}`,
  event: ['icd_governed.joined(', `, case when rules is not null then json_build_object('releasePolicy', rules) end)`],
  last: `${GOVERN_SAYS_3.last}  if rules is not null then update icd_governed.projects set release_policy = rules, policy_sum = icd_governed.checksum(icd_governed.effective_policy(rules, roles, allow_self)) where project_id = p; end if;\n`,
};

/** From form 5 on a project can hold software as blocks, and then says so from the first event on. */
export const GOVERN_SAYS_5 = { ...GOVERN_SAYS_4, kept: GOVERN_SAYS_4.kept.replace(NEEDS_ALSO, () => NEEDS_ALSO_5) };

/** For the administrator alone: moves a project over. */
export const GOVERN = (verb: Verb, forms: string, says = GOVERN_SAYS_1) => String.raw`${verb} function icd_governed.govern(p bigint, manager name, roles text[], allow_self boolean, reason text) returns void
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  content json;
  a pg_catalog.pg_roles;
  bad text;
${says.is}begin
  -- With an older view of the data than the lock gives, somebody's last change would be missing in what is sealed.
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  perform from icd_workbench.projects where id = p for update;
  if not found then raise exception 'There is no such project.'; end if;
${says.first}  select value into content from icd_workbench.project_parts where project_id = p and name = 'committed';
  if not icd_governed.is_design(content) or not exists (select from icd_workbench.projects where id = p and format in (${forms}))
    or not exists (select from icd_workbench.project_parts where project_id = p and name = 'oldNames')
    or exists (select from jsonb_array_elements_text(icd_governed.shapes() -> 'needed') k where not exists (select from icd_workbench.project_parts where project_id = p and name = k)) then
    raise exception 'This project is of an older form, or was not stored by this version. Open it in ICD Workbench and save it first.';
  end if;
  -- Of a record that cannot be read nobody could open the project, and nobody could take it out any more.
  bad := icd_governed.unreadable(p);
  if bad is not null then raise exception 'ICD Workbench could not read %. Mend or remove it first. Nothing was changed.', bad; end if;
  if not icd_governed.are_roles(roles) or allow_self is null or icd_governed.blank(reason) then raise exception 'Name at least one approval, say whether people may approve their own work, and give a reason.'; end if;
  select * into a from pg_catalog.pg_roles r where r.rolname = manager;
  if a.oid is null or not a.rolcanlogin or icd_governed.above(a.oid) then raise exception 'The account % cannot be the project manager: it does not exist, cannot sign in, or is above the rules${says.above}; end if;
${says.rules}  -- The parts that say where the records are. One that is not there yet would leave the records unread.
  insert into icd_workbench.project_parts (project_id, name, kind) select p, x, 'list' from unnest('{history,baselines,dispositions,approvalRecords}'::text[]) x on conflict (project_id, name) do nothing;
  if exists (select from icd_workbench.project_parts where project_id = p and name in ('history', 'baselines', 'dispositions', 'approvalRecords') and kind <> 'list') then raise exception 'The records of this project are not stored as lists. It cannot be governed.'; end if;
  -- Before it is governed: from then on these are closed, to an administrator as well.
  perform icd_governed.put_part(p, 'approvals', to_json(roles));
  perform icd_governed.put_part(p, 'missingApprovals', '"block"');
${says.kept}  -- A version of the workbench that does not know governed projects leaves one with this number alone.
  update icd_workbench.projects set format = format + 1000 where id = p;
  insert into icd_governed.projects (project_id, events, revision, checksum, required, self_approval)
    values (p, 1, coalesce((select data ->> 'rev' from icd_workbench.history where project_id = p order by position limit 1), 'r0'), icd_governed.checksum(content), roles, allow_self);
  insert into icd_governed.rights values (p, manager, a.oid, 'manage', '');
  perform icd_governed.record(p, 'governed', ${says.event[0]}(select row_to_json(x) from (select reason, manager, 1 as commit, 1 as policy, roles as required, allow_self as "selfApproval",
    (select checksum from icd_governed.projects where project_id = p) as after, false as verified,
    (select coalesce(json_agg(json_build_object('in', o.t, 'record', o.record, 'copy', o.copy, 'seal', icd_governed.sum_of(o.data::text)) order by o.t, o.record, o.copy), '[]') from (
      select 'history' as t, record, copy, data from icd_workbench.history where project_id = p
      union all select 'baselines', record, copy, data from icd_workbench.baselines where project_id = p
      union all select 'approval_records', record, copy, data from icd_workbench.approval_records where project_id = p
      union all select 'dispositions', record, copy, data from icd_workbench.dispositions where project_id = p) o) as earlier) x)${says.event[1]});
${says.last}end $$;`;

/** What stands before govern() in form 1. */
export const GOVERN_IS = String.raw`-- For the administrator: moves a project over. What was recorded before is sealed as it is, and marked as not verified.`;

/** How a project stands for the account that asks. */
export const STANDING = (verb: Verb, more = '') => String.raw`-- For the workbench: how a governed project stands for the account that asks. Null for another project, and for one it may not read.
${verb} function icd_governed.standing(project_name text) returns json
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select json_build_object('format', (select format from icd_governed.meta), 'project', s.project_id, 'events', s.events, 'commit', s.commit_no, 'policy', s.policy_no, 'decisions', s.decisions_no,
    'mayEdit', icd_governed.may(s.project_id, 'edit'), 'account', session_user, 'required', s.required, 'selfApproval', s.self_approval,
    'rights', (select coalesce(json_agg(json_build_object('right', r.what, 'role', r.role) order by r.what, r.role), '[]') from icd_governed.rights r where r.project_id = s.project_id and r.login = session_user and icd_governed.may(s.project_id, r.what, r.role)),
${more}    'releases', (select count(*) from icd_governed.events e where e.project_id = s.project_id and e.action = 'release'),
    -- Those from before the project was governed. They never count.
    'earlier', (select coalesce(json_agg(a.data order by a.position, a.record, a.copy), '[]') from icd_workbench.approval_records a where a.project_id = s.project_id),
    'approvals', (select coalesce(json_agg(json_build_object('event', e.number, 'role', e.data ->> 'role', 'name', e.login, 'date', e.at, 'revision', e.data ->> 'revision', 'checksum', e.data ->> 'checksum',
        'counts', e.number in (select c.number from icd_governed.counting(s.project_id) c)) order by e.number desc), '[]')
      from icd_governed.events e where e.project_id = s.project_id and e.action = 'approve'
        and not exists (select from icd_governed.events r where r.project_id = s.project_id and r.action = 'revoke' and (r.data ->> 'approval')::bigint = e.number)))
  from icd_governed.projects s join icd_workbench.projects w on w.id = s.project_id where w.name = project_name and icd_governed.may(s.project_id, 'read')
$$;`;
