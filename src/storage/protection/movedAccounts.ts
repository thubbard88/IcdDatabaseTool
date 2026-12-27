import { LIMITS, said } from '../../core/stored/acts';

/**
 * Who wrote what is not released yet, where accounts are not as they were recorded? What is recorded names an account by its name and its
 * number. An account can have got another name since, or be gone, and on another server every account has another number. From form 3 on
 * everybody counts as an author whom the number or the name can stand for. Where that does not settle it, approvals wait until an
 * administrator has named somebody. That only ever adds authors.
 */

export const MOVED = String.raw`-- Every pair of a name and a number that the records of a project hold: who acted, wrote, was given a right or was named, and icd_owner at each commit.
create function icd_governed.recorded(p bigint) returns table (login text, id bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  select e.login, (e.data ->> 'loginId')::bigint from icd_governed.events e where e.project_id = p
  union select x ->> 'login', (x ->> 'loginId')::bigint from icd_governed.events e cross join lateral json_array_elements(e.data -> 'authors') x where e.project_id = p and e.action = 'commit'
  union select e.data ->> 'to', (e.data ->> 'toId')::bigint from icd_governed.events e where e.project_id = p and e.action = 'right'
  union select 'icd_owner', (e.data ->> 'ownerId')::bigint from icd_governed.events e where e.project_id = p and e.action = 'commit' and e.data ->> 'ownerId' is not null
  union select x ->> 'to', (x ->> 'toId')::bigint from icd_governed.events e cross join lateral json_array_elements(e.data -> 'accounts') x where e.project_id = p and e.action = 'confirmed' and x ->> 'toId' is not null
  union select r.login::text, r.login_id::bigint from icd_governed.rights r where r.project_id = p
  union select c.login::text, c.login_id::bigint from icd_governed.contributors c where c.project_id = p
$$;

-- The authors of what the next release would add, the newest commit in any case. With "edits" also those of edits that no commit holds yet. With each
-- come the other names that its number was recorded with, and the accounts that an administrator named for it.
create function icd_governed.authors(p bigint, edits boolean) returns table (login text, id bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  with recursive pairs as materialized (select r.login, r.id from icd_governed.recorded(p) r),
  named as materialized (select x ->> 'login' as login, (x ->> 'loginId')::bigint as id, x ->> 'to' as new_login, (x ->> 'toId')::bigint as new_id
    from icd_governed.events e cross join lateral json_array_elements(e.data -> 'accounts') x where e.project_id = p and e.action = 'confirmed' and x ->> 'toId' is not null),
  -- An author by a number that somebody else had before is one too many, and none is one too few.
  leads (login, id, new_login, new_id) as materialized (select a.login, a.id, b.login, b.id from pairs a join pairs b on b.id = a.id and b.login <> a.login union select n.login, n.id, n.new_login, n.new_id from named n),
  found (login, id) as (
    (select x ->> 'login', (x ->> 'loginId')::bigint
      from icd_governed.events e join icd_governed.projects s on s.project_id = e.project_id cross join lateral json_array_elements(e.data -> 'authors') x
      where e.project_id = p and e.action = 'commit' and ((e.data ->> 'commit')::integer = s.commit_no
        or (e.data ->> 'commit')::integer > coalesce((select max((r.data ->> 'commit')::integer) from icd_governed.events r where r.project_id = p and r.action = 'release'), 0))
    union select c.login::text, c.login_id::bigint from icd_governed.contributors c where edits and c.project_id = p)
    union select l.new_login, l.new_id from found f join leads l on l.login = f.login and l.id = f.id)
  select f.login, f.id from found f
$$;

create or replace function icd_governed.is_author(p bigint, who oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  -- By its number, as it may have another name now, and by its name, as somebody may have made the account anew.
  select exists (select from icd_governed.authors(p, false) x where x.id = who::bigint or x.login = (select a.rolname::text from pg_catalog.pg_roles a where a.oid = who))
$$;

-- The authors of whom it cannot be known who they are here, until an administrator has said it. Where the number has the same name, it is that account.
-- Where it has another one, that is a new name of the account, unless something else that is recorded has a name here under another number:
-- then the numbers can be those of another server. And where nobody has the number, the same person can have another account.
create function icd_governed.strangers(p bigint, edits boolean) returns table (login text, id bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  select x.login, x.id from icd_governed.authors(p, edits) x left join pg_catalog.pg_roles n on n.oid::bigint = x.id
  where n.rolname::text is distinct from x.login
    and (n.oid is null or exists (select from icd_governed.recorded(p) r join pg_catalog.pg_roles a on a.rolname = r.login where a.oid::bigint <> r.id and r.id <> x.id))
    and not exists (select from icd_governed.events e cross join lateral json_array_elements(e.data -> 'accounts') y where e.project_id = p and e.action = 'confirmed' and y ->> 'login' = x.login and (y ->> 'loginId')::bigint = x.id)
$$;

-- For the administrator, in all governed projects at once: for whom an author counts here. "accounts" has the recorded name of each, with the name of an
-- account here, or null when nobody has one any more: '{"mia": "mia", "ann": "anna", "old": null}'. It only adds authors: whoever has the recorded
-- number or name goes on counting. It changes no right. It gives the authors before and after, by the names of accounts that are here.
create function icd_governed.confirm(accounts jsonb, reason text) returns table (project text, authors_before text, authors_after text) language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  bad text;
  who json;
  g record;
begin
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  -- In the order that every act has.
  perform from icd_workbench.projects w where w.id in (select s.project_id from icd_governed.projects s) order by w.id for share;
  perform from icd_governed.projects s order by s.project_id for update;
  if icd_governed.blank(reason) or length(reason) > ${LIMITS.reason} then raise exception 'Give a reason of ${said(LIMITS.reason)} characters. Nothing was changed.'; end if;
  if jsonb_typeof(accounts) is distinct from 'object' or exists (select from jsonb_each(accounts) x where jsonb_typeof(x.value) not in ('string', 'null')) then raise exception 'Give each account by its recorded name, with the name of an account here, or null when nobody has one any more. Nothing was changed.'; end if;
  select string_agg(x.value, ', ' order by x.value) into bad from jsonb_each_text(accounts) x where x.value is not null and not exists (select from pg_catalog.pg_roles r where r.rolname = x.value);
  if bad is not null then raise exception 'There is no account % here. Nothing was changed.', bad; end if;
  select string_agg(k, ', ' order by k) into bad from jsonb_object_keys(accounts) k where not exists (select from icd_governed.projects s cross join lateral icd_governed.strangers(s.project_id, true) u where u.login = k);
  if bad is not null then raise exception 'No project waits to know who this is: %. Nothing was changed.', bad; end if;
  -- By the number, by the name, and by each other name that the number was recorded with.
  select string_agg(distinct format('%s (for %s)', r.rolname, u.login), ', ') into bad from icd_governed.projects s cross join lateral icd_governed.strangers(s.project_id, true) u
    join lateral (select v.login from icd_governed.recorded(s.project_id) v where v.id = u.id) v on true join pg_catalog.pg_roles r on r.oid::bigint = u.id or r.rolname::text = v.login
    where accounts ? u.login and accounts ->> u.login is null;
  if bad is not null then raise exception 'These accounts are here, with the number or a name of somebody who is said to have none: %. They count as authors. Name one of them, or the account that the person has now. Nothing was changed.', bad; end if;
  for g in select s.project_id, w.name from icd_governed.projects s join icd_workbench.projects w on w.id = s.project_id order by s.project_id loop
    select json_agg(json_build_object('login', u.login, 'loginId', u.id, 'to', r.rolname, 'toId', r.oid::bigint) order by u.login, u.id) into who
      from icd_governed.strangers(g.project_id, true) u left join pg_catalog.pg_roles r on r.rolname = accounts ->> u.login where accounts ? u.login;
    continue when who is null;
    project := g.name;
    select string_agg(r.rolname, ', ' order by r.rolname) into authors_before from pg_catalog.pg_roles r where exists (select from icd_governed.authors(g.project_id, true) x where x.id = r.oid::bigint or x.login = r.rolname::text);
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'confirmed', json_build_object('reason', reason, 'accounts', who));
    select string_agg(r.rolname, ', ' order by r.rolname) into authors_after from pg_catalog.pg_roles r where exists (select from icd_governed.authors(g.project_id, true) x where x.id = r.oid::bigint or x.login = r.rolname::text);
    return next;
  end loop;
end $$;`;

/** What a commit records beside its authors: a pair of name and number that is there whoever has another name since. */
export const COMMIT_OWNER = `'ownerId', (select oid::bigint from pg_catalog.pg_roles where rolname = 'icd_owner'), `;
/** A line of faults(). Whoever may approve their own work needs nobody to know. */
export const STRANGERS = `    union all select format('It is not known who these authors of what is not released yet are here: %s. An administrator of the database says it, with null for somebody who has no account any more: select * from icd_governed.confirm(''{"name as recorded": "name here"}'', ''why'');', string_agg(distinct x.login, ', '))
      from icd_governed.projects s cross join lateral icd_governed.strangers(p, false) x where s.project_id = p and not s.self_approval having count(*) > 0`;
