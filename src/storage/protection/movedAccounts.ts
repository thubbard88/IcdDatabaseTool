import { LIMITS, said } from '../../core/stored/acts';

/**
 * Who wrote what is not released yet, where accounts are not as they were recorded? An author is a pair of a name and a number. It is known
 * here only while an account has exactly that name and that number. After a new name, or on another server, an administrator says whose it is.
 * From form 3 on nothing here concludes that from a name or a number alone: on another server either can belong to somebody else.
 */

/**
 * Two people can have had one number, or one name, after each other. Each of them is noted. Where they had both, one note stands for the edits of both:
 * so it keeps after which event the first edit came, and after which the last. Edits from before form 3 count from the beginning.
 */
export const CONTRIBUTORS_BY_PAIR = `alter table icd_governed.contributors add column first_after bigint default 0, add column last_after bigint default 0, drop constraint contributors_pkey, add primary key (project_id, login_id, login);
alter table icd_governed.contributors alter column first_after drop default, alter column last_after drop default;`;

export const MOVED = String.raw`-- The authors of what the next release would add, the newest commit in any case, as they were recorded, and the accounts that an administrator named
-- for them. With "edits" also those of edits that no commit holds yet. What was written under one name and number can be by
-- several people after each other. "first" is the event after which the first of it came, and "last" that of the newest. Each answer after "first" adds its account, as
-- something can be by that person. Only one after "last" settles all of it: see strangers().
create function icd_governed.authors(p bigint, edits boolean) returns table (login text, id bigint, first bigint, last bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  with recursive named as materialized (select e.number, x ->> 'login' as login, (x ->> 'loginId')::bigint as id, x ->> 'to' as new_login, (x ->> 'toId')::bigint as new_id
    from icd_governed.events e cross join lateral json_array_elements(e.data -> 'accounts') x where e.project_id = p and e.action = 'confirmed' and x ->> 'toId' is not null),
  found (login, id, first, last) as (
    (select x ->> 'login', (x ->> 'loginId')::bigint, coalesce(m.first, e.number), case when x ->> 'login' = e.login and x ->> 'loginId' = e.data ->> 'loginId' then e.number else coalesce(m.last, e.number) end
      from icd_governed.events e join icd_governed.projects s on s.project_id = e.project_id cross join lateral json_array_elements(e.data -> 'authors') x
      left join lateral (select (n ->> 'firstAfter')::bigint as first, (n ->> 'lastAfter')::bigint as last from json_array_elements(case when json_typeof(e.data -> 'noted') = 'array' then e.data -> 'noted' else '[]' end) n
        where n ->> 'login' = x ->> 'login' and n ->> 'loginId' = x ->> 'loginId') m on true
      where e.project_id = p and e.action = 'commit' and ((e.data ->> 'commit')::integer = s.commit_no
        or (e.data ->> 'commit')::integer > coalesce((select max((r.data ->> 'commit')::integer) from icd_governed.events r where r.project_id = p and r.action = 'release'), 0))
    union select c.login::text, c.login_id::bigint, coalesce(c.first_after, 0), coalesce(c.last_after, 0) from icd_governed.contributors c where edits and c.project_id = p)
    union select n.new_login, n.new_id, n.number, n.number from found f join named n on n.login = f.login and n.id = f.id and n.number > f.first)
  select f.login, f.id, f.first, f.last from found f
$$;

create or replace function icd_governed.is_author(p bigint, who oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  -- By name and number together. Where an author has no such account here, approvals wait: see strangers().
  select exists (select from icd_governed.authors(p, false) x join pg_catalog.pg_roles a on a.oid::bigint = x.id and a.rolname::text = x.login where a.oid = who)
$$;

-- The authors that no account here has the name and the number of, until an administrator has said whose they are. That nobody has an account any
-- more holds as long as nobody comes to the name or the number who was not named then.
create function icd_governed.strangers(p bigint, edits boolean) returns table (login text, id bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  select distinct x.login, x.id from icd_governed.authors(p, edits) x
  where not exists (select from pg_catalog.pg_roles a where a.oid::bigint = x.id and a.rolname::text = x.login)
    and not exists (select from icd_governed.events e cross join lateral json_array_elements(e.data -> 'accounts') y
      where e.project_id = p and e.action = 'confirmed' and e.number > x.last and y ->> 'login' = x.login and (y ->> 'loginId')::bigint = x.id and (y ->> 'toId' is not null
        or not exists (select from pg_catalog.pg_roles a where (a.oid::bigint = x.id or a.rolname::text = x.login)
          and not exists (select from json_array_elements(y -> 'others') o where o ->> 'login' = a.rolname::text and (o ->> 'loginId')::bigint = a.oid::bigint))))
$$;

-- For the administrator, in all governed projects at once: whose account here an author is. "answers" is a list with the recorded name and number of each and
-- the name of the account that the same person has here: '[{"name": "ann", "number": 16390, "is": "anna"}]'. Null in "is" says that the person has none any more.
-- Accounts here with that name or that number are then named in "others", as those of other people. It only adds authors, and changes no right. It
-- gives the authors before and after, by the names of accounts here.
create function icd_governed.confirm(answers jsonb, reason text) returns table (project text, authors_before text, authors_after text) language plpgsql set search_path = pg_catalog, pg_temp as $$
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
  -- In steps, as the server may look at parts of one condition in any order.
  bad := 'Give a list with the "name" and the "number" of each author as they are recorded, and in "is" the name of an account here, or null. With null, "others" can have a list of names. Nothing was changed.';
  if jsonb_typeof(answers) is distinct from 'array' then raise exception '%', bad; end if;
  if jsonb_array_length(answers) = 0 or exists (select from jsonb_array_elements(answers) x where jsonb_typeof(x) <> 'object') then raise exception '%', bad; end if;
  if exists (select from jsonb_array_elements(answers) x where jsonb_typeof(x -> 'name') is distinct from 'string' or jsonb_typeof(x -> 'number') is distinct from 'number' or coalesce(x ->> 'number', '') !~ '^[0-9]{1,10}$'
    or coalesce(jsonb_typeof(x -> 'is'), '') not in ('string', 'null') or jsonb_typeof(x -> 'others') <> 'array' or x ? 'others' and jsonb_typeof(x -> 'is') <> 'null') then raise exception '%', bad; end if;
  if exists (select from jsonb_array_elements(answers) x cross join lateral jsonb_array_elements(x -> 'others') o where jsonb_typeof(o) <> 'string') then raise exception '%', bad; end if;
  if (select count(*) > count(distinct (x ->> 'name', x ->> 'number')) from jsonb_array_elements(answers) x) then raise exception 'Say one thing of each author. Nothing was changed.'; end if;
  select string_agg(distinct n, ', ') into bad from (select x ->> 'is' as n from jsonb_array_elements(answers) x union all select o from jsonb_array_elements(answers) x cross join lateral jsonb_array_elements_text(x -> 'others') o) y
    where n is not null and not exists (select from pg_catalog.pg_roles r where r.rolname::text = n);
  if bad is not null then raise exception 'There is no account % here. Nothing was changed.', bad; end if;
  select string_agg(format('%s with the number %s', x ->> 'name', x ->> 'number'), ', ') into bad from jsonb_array_elements(answers) x
    where not exists (select from icd_governed.projects s cross join lateral icd_governed.authors(s.project_id, true) u where u.login = x ->> 'name' and u.id = (x ->> 'number')::bigint);
  if bad is not null then raise exception 'No project has this author of something that is not released yet: %. Nothing was changed.', bad; end if;
  select string_agg(format('%s for %s with the number %s', r.rolname, x ->> 'name', x ->> 'number'), ', ' order by r.rolname) into bad from jsonb_array_elements(answers) x
    join pg_catalog.pg_roles r on r.oid::bigint = (x ->> 'number')::bigint or r.rolname::text = x ->> 'name'
    where x ->> 'is' is null and not coalesce(x -> 'others' ? r.rolname::text, false);
  if bad is not null then raise exception 'An account here has the name or the number of an author who is said to have none: %. Name it in "is" when it is that person, or in "others" when it is somebody else. Nothing was changed.', bad; end if;
  for g in select s.project_id, w.name from icd_governed.projects s join icd_workbench.projects w on w.id = s.project_id order by s.project_id loop
    select json_agg(json_build_object('login', u.login, 'loginId', u.id, 'to', r.rolname, 'toId', r.oid::bigint, 'others',
        (select coalesce(json_agg(json_build_object('login', o.rolname, 'loginId', o.oid::bigint) order by o.rolname), '[]') from pg_catalog.pg_roles o where x -> 'others' ? o.rolname::text)) order by u.login, u.id) into who
      from jsonb_array_elements(answers) x join (select distinct a.login, a.id from icd_governed.authors(g.project_id, true) a) u on u.login = x ->> 'name' and u.id = (x ->> 'number')::bigint left join pg_catalog.pg_roles r on r.rolname::text = x ->> 'is';
    continue when who is null;
    project := g.name;
    select string_agg(r.rolname, ', ' order by r.rolname) into authors_before from (select distinct a.login, a.id from icd_governed.authors(g.project_id, true) a) x join pg_catalog.pg_roles r on r.oid::bigint = x.id and r.rolname::text = x.login;
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'confirmed', json_build_object('reason', reason, 'accounts', who));
    select string_agg(r.rolname, ', ' order by r.rolname) into authors_after from (select distinct a.login, a.id from icd_governed.authors(g.project_id, true) a) x join pg_catalog.pg_roles r on r.oid::bigint = x.id and r.rolname::text = x.login;
    return next;
  end loop;
end $$;`;

/** What a commit records of those whose edits it may hold: after which event the first and the last one came. For whoever commits, the commit is the last. */
export const COMMIT_NOTES = {
  is: '  noted json;\n',
  first: `    select json_agg(json_build_object('login', c.login, 'loginId', c.login_id::bigint, 'firstAfter', coalesce(c.first_after, 0), 'lastAfter', coalesce(c.last_after, 0)) order by c.login_id, c.login) into noted from icd_governed.contributors c where c.project_id = p;\n`,
  then: `'noted', noted, `,
};
/** Lines of faults(), one for each author. It gives no finished answer: the name and the number that are here prove nothing. Whoever may approve their own work needs nobody to know. */
export const STRANGERS = `    union all select format('It is not known who %s with the number %s is here, an author of what is not released yet. %s, and %s. An administrator of the database says whose account it is: select * from icd_governed.confirm(%L, ''why''); Find out first who it was.',
        x.login, x.id, case when n.oid is null then format('Nobody here has the name %s', x.login) else format('The name %s has the number %s here', n.rolname, n.oid) end, case when i.oid is null then format('nobody the number %s', x.id) else format('the number %s belongs to %s', i.oid, i.rolname) end,
        json_build_array(json_build_object('name', x.login, 'number', x.id, 'is', '...')))
      from icd_governed.projects s cross join lateral icd_governed.strangers(p, false) x left join pg_catalog.pg_roles n on n.rolname::text = x.login left join pg_catalog.pg_roles i on i.oid::bigint = x.id where s.project_id = p and not s.self_approval`;
