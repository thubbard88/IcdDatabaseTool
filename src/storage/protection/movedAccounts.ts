import { LIMITS, said } from '../../core/stored/acts';

/**
 * Who is who after a move? What is recorded names an account by its name and its number. On another server every account has another number,
 * and somebody may have another name as well. From form 3 on an administrator says who is who, an event keeps it, and authors follow it.
 */

/** Numbers from here on stand for accounts that are gone. A server gives them last of all. */
const GONE = 4294960000;

/** What stands in "meta" of the server that the accounts were confirmed on. */
export const SERVER_COLUMN = String.raw`-- The server that the numbers of the accounts belong to, as here() says it. Empty: not known, so that the accounts have to be confirmed.
alter table icd_governed.meta add column server text not null default '';`;

export const MOVED = String.raw`-- Which server this is: its own number, which a copy of its files keeps, and that of icd_owner, which is another one where the accounts were made anew.
create function icd_governed.here() returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select (select system_identifier::text from pg_control_system()) || '/' || (select r.oid::text from pg_catalog.pg_roles r where r.rolname = 'icd_owner')
$$;

-- Whether the database came from another server and nobody has confirmed the accounts since.
create function icd_governed.moved() returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select (select m.server from icd_governed.meta m) is distinct from icd_governed.here()
$$;

-- The authors of what the next release would add, the newest commit in any case, with the number that each has now: every event "moved" after
-- a commit says which number became which.
create function icd_governed.authors(p bigint) returns table (login text, id bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  with recursive moves as (select e.number, row_number() over (order by e.number) as nth, e.data -> 'accounts' as said from icd_governed.events e where e.project_id = p and e.action = 'moved'),
  followed (nth, login, id) as (
    select (select count(*) from moves m where m.number < e.number), x ->> 'login', (x ->> 'loginId')::bigint
      from icd_governed.events e join icd_governed.projects s on s.project_id = e.project_id cross join lateral json_array_elements(e.data -> 'authors') x
      where e.project_id = p and e.action = 'commit' and ((e.data ->> 'commit')::integer = s.commit_no
        or (e.data ->> 'commit')::integer > coalesce((select max((r.data ->> 'commit')::integer) from icd_governed.events r where r.project_id = p and r.action = 'release'), 0))
    union all
    select f.nth + 1, f.login, coalesce((y ->> 'toId')::bigint, f.id) from followed f join moves m on m.nth = f.nth + 1 left join lateral json_array_elements(m.said) y on (y ->> 'loginId')::bigint = f.id)
  select distinct f.login, f.id from followed f where f.nth = (select count(*) from moves)
$$;

create or replace function icd_governed.is_author(p bigint, who oid) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  -- By its number, as it may have another name now, and by its name, as somebody may have made the account anew.
  select exists (select from icd_governed.authors(p) x where x.id = who::bigint or x.login = (select a.rolname::text from pg_catalog.pg_roles a where a.oid = who))
$$;

-- The authors, those of edits in no commit yet included, of whom an administrator has to say who they are: after a move all of them, and
-- otherwise those whose account is not there any more, by its number or its name. The same person could have another one now.
create function icd_governed.strangers(p bigint) returns table (login text, id bigint) language sql stable set search_path = pg_catalog, pg_temp as $$
  select x.login, x.id from (select a.login, a.id from icd_governed.authors(p) a union select c.login::text, c.login_id::bigint from icd_governed.contributors c where c.project_id = p) x
  where x.id < ${GONE} and (icd_governed.moved() or not exists (select from pg_catalog.pg_roles r where r.oid::bigint = x.id or r.rolname::text = x.login))
$$;

-- For the administrator, in all governed projects at once. "accounts" has a name as it was for each account, with the name that the same person has
-- here, or null when the account is gone: '{"mia": "mia", "ann": "anna", "old": null}'. A name stands for its number, so whoever had another
-- name before with the same number is the same person. After a move, the rights of those who are named here count again, under the name that they have now.
create function icd_governed.confirm(accounts jsonb, reason text) returns void language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  was_moved boolean := icd_governed.moved();
  bad text;
  who json;
  kept json;
  g record;
begin
  if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Run this in a transaction with the isolation level "read committed".'; end if;
  -- In the order that every act has.
  perform from icd_workbench.projects w where w.id in (select project_id from icd_governed.projects) order by w.id for share;
  perform from icd_governed.projects order by project_id for update;
  if icd_governed.blank(reason) or length(reason) > ${LIMITS.reason} then raise exception 'Give a reason of ${said(LIMITS.reason)} characters. Nothing was changed.'; end if;
  if jsonb_typeof(accounts) is distinct from 'object' or exists (select from jsonb_each(accounts) x where jsonb_typeof(x.value) not in ('string', 'null')) then raise exception 'Give each account by its name as it was, with its name here, or null when it is gone. Nothing was changed.'; end if;
  select string_agg(x.value, ', ' order by x.value) into bad from jsonb_each_text(accounts) x where x.value is not null and not exists (select from pg_catalog.pg_roles r where r.rolname = x.value);
  if bad is not null then raise exception 'There is no account % here. Nothing was changed.', bad; end if;
  if not was_moved and not exists (select from icd_governed.projects s cross join lateral icd_governed.strangers(s.project_id)) then raise exception 'The accounts are known. There is nothing to confirm, and nothing was changed.'; end if;
  -- One number may have had two names. It is enough to say it of one of them.
  select string_agg(distinct u.login, ', ') into bad from icd_governed.projects s cross join lateral icd_governed.strangers(s.project_id) u where not exists (
    select from (select login, id from icd_governed.strangers(s.project_id) union select r.login::text, r.login_id::bigint from icd_governed.rights r where was_moved and r.project_id = s.project_id) k where k.id = u.id and accounts ? k.login);
  if bad is not null then raise exception 'Say who these accounts are here, or null for one that is gone, as they wrote what is not released yet: %. Nothing was changed.', bad; end if;
  select string_agg(k, ', ' order by k) into bad from jsonb_object_keys(accounts) k where not exists (select from icd_governed.projects s cross join lateral icd_governed.strangers(s.project_id) u where u.login = k)
    and not (was_moved and exists (select from icd_governed.rights r where r.login::text = k));
  if bad is not null then raise exception 'No project waits to know who this is: %. Nothing was changed.', bad; end if;
  for g in select project_id from icd_governed.projects order by project_id loop
    select coalesce(json_agg(json_build_object('login', x.login, 'loginId', x.id, 'to', x.here, 'toId', x.number) order by x.login, x.id), '[]') into who from (
      select k.login, k.id, accounts ->> k.login as here, coalesce((select r.oid::bigint from pg_catalog.pg_roles r where r.rolname = accounts ->> k.login), ${GONE} + dense_rank() over (order by k.id) + (select count(*) from icd_governed.contributors c where c.project_id = g.project_id and c.login_id::bigint >= ${GONE})) as number
      from (select u.login, u.id from icd_governed.strangers(g.project_id) u union select r.login::text, r.login_id::bigint from icd_governed.rights r where was_moved and r.project_id = g.project_id) k where accounts ? k.login) x;
    continue when not was_moved and who::text = '[]';
    -- Edits that are in no commit yet have the same authors as before.
    select json_agg(json_build_object('id', coalesce((y ->> 'toId')::bigint, c.login_id::bigint), 'login', coalesce(y ->> 'to', c.login::text))) into kept
      from icd_governed.contributors c left join lateral json_array_elements(who) y on (y ->> 'loginId')::bigint = c.login_id::bigint where c.project_id = g.project_id;
    delete from icd_governed.contributors c where c.project_id = g.project_id;
    insert into icd_governed.contributors (project_id, login_id, login) select distinct on (x.id) g.project_id, x.id::oid, x.login from json_to_recordset(kept) x (id bigint, login name) order by x.id, x.login;
    -- So do rights, of accounts that are here. Those of the others stay as they were, and count for nobody.
    if was_moved then
      select json_agg(json_build_object('login', a.rolname, 'id', a.oid::bigint, 'what', r.what, 'role', r.role)) into kept
        from icd_governed.rights r join pg_catalog.pg_roles a on a.rolname = accounts ->> r.login::text where r.project_id = g.project_id;
      delete from icd_governed.rights r where r.project_id = g.project_id and accounts ->> r.login::text is not null;
      insert into icd_governed.rights (project_id, login, login_id, what, role) select distinct g.project_id, x.login, x.id::oid, x.what, x.role from json_to_recordset(kept) x (login name, id bigint, what text, role text)
        on conflict (project_id, login, what, role) do update set login_id = excluded.login_id;
    end if;
    perform icd_governed.take(g.project_id);
    perform icd_governed.record(g.project_id, 'moved', json_build_object('reason', reason, 'accounts', who));
  end loop;
  update icd_governed.meta set server = icd_governed.here();
end $$;`;

/** From form 3 on the update sets it. What names an account that is not here by both its name and its number may be from another server. */
export const SERVER_FIRST = String.raw`update icd_governed.meta set server = case when exists (
    select from icd_governed.projects s cross join lateral (select a.login, a.id from icd_governed.authors(s.project_id) a union all select c.login::text, c.login_id::bigint from icd_governed.contributors c where c.project_id = s.project_id) x
    where not exists (select from pg_catalog.pg_roles r where r.oid::bigint = x.id and r.rolname::text = x.login))
  or exists (select from icd_governed.rights t join pg_catalog.pg_roles r on r.rolname = t.login where r.oid <> t.login_id) then '' else icd_governed.here() end;`;
/** A new author would come among numbers of another server. */
export const COMMIT_WAITS_MOVED = `      when icd_governed.moved() then 'This database came from another server. An administrator of the database confirms the accounts first. The page "Protection, rights and events" says how.'\n`;
/** Lines of faults(). */
export const STRANGERS = `    union all select format('This database came from another server, or accounts were made anew, so it is not known who is who. Commits wait as well. An administrator of the database says it: select icd_governed.confirm(''{"name before": "name here"}'', ''why''); It has to name %s.',
      coalesce((select string_agg(distinct x.login, ', ') from icd_governed.strangers(p) x) || ', and the project manager', 'the project manager')) where icd_governed.moved()
    union all select format('Part of what is not released yet was written by an account that is gone: %s. The same person may have another one. An administrator of the database says it, with null for somebody who has none: select icd_governed.confirm(''{"name before": "name here"}'', ''why'');', string_agg(distinct x.login, ', '))
      from icd_governed.strangers(p) x where not icd_governed.moved() having count(*) > 0`;
