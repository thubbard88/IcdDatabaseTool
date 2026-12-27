import { LIMITS } from '../../core/stored/limits';
import { FILE_KINDS, LEVELS, POLICY_FORM, PRESETS, RULES } from '../../core/releasePolicy';

/**
 * What does a release policy say, and is it one? The server reads it as strictly as the program does (src/core/releasePolicy.ts), and says
 * the same in the same words. The rules, their levels, the kinds of file and the presets come from there, as data in shapes().
 */

/** How long the record of a policy can be, in characters. One is some hundred long. */
export const POLICY_LENGTH = 10_000;
/** The form of a project from which on it can hold a policy, and what its part "needs" then says. */
export const POLICY_FROM = 7;
export const POLICY_NEED = 'release-policy';

/** As lists, since the order counts: the first thing that is wrong is the one that is said. */
export const POLICY_DATA = {
  levels: LEVELS, rules: Object.entries(RULES), files: FILE_KINDS,
  presets: Object.entries(PRESETS).map(([name, { rules, files }]) => [name, rules, files]),
};

/** The two new fields in the row of a project. */
export const POLICY_COLUMNS = `alter table icd_governed.projects add column release_policy json, add column policy_sum text, add constraint projects_policy_check check ((release_policy is null) = (policy_sum is null));`;

const UNKNOWN = 'which this version does not know.';
export const POLICY = String.raw`-- What a record in the release policy has too much, or too little. There are no defaults: every field is written.
create function icd_governed.fields_error(v json, fields text[]) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce((select format('The release policy has %s, ${UNKNOWN}', to_json(k)) from json_object_keys(v) with ordinality x (k, n) where k <> all (fields) order by n limit 1),
    (select format('The release policy lacks "%s".', k) from unnest(fields) with ordinality x (k, n) where v -> k is null order by n limit 1))
$$;

-- Why a release policy cannot be read, in the words of the program, or null.
create function icd_governed.policy_error(v json) returns text language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare
  known jsonb := icd_governed.shapes() -> 'policy';
  x record;
  said json;
  bad text;
  given jsonb;
begin
  if v is null or json_typeof(v) <> 'object' then return 'The release policy is not a record.'; end if;
  if length(v::text) > ${POLICY_LENGTH} then return 'The release policy is longer than a governed project takes.'; end if;
  if not icd_governed.sound(v) then return 'The release policy holds something that cannot be kept, such as a key that is there twice.'; end if;
  -- The form first: a newer one may well have keys of its own.
  said := v -> 'form';
  if said is not null and (case when json_typeof(said) = 'number' then (said #>> '{}')::numeric <> ${POLICY_FORM} else true end) then return format('The release policy has form %s, ${UNKNOWN}', said); end if;
  bad := icd_governed.fields_error(v, '{form,number,preset,rules,files,recheck}');
  if bad is not null then return bad; end if;
  said := v -> 'number';
  if (case when json_typeof(said) = 'number' then (said #>> '{}')::numeric <> trunc((said #>> '{}')::numeric) or (said #>> '{}')::numeric not between 1 and ${Number.MAX_SAFE_INTEGER} else true end) then
    return '"number" in the release policy must be a whole number of 1 or more.';
  end if;
  said := v -> 'preset';
  if json_typeof(said) <> 'string' or said #>> '{}' <> 'own' and not exists (select from jsonb_array_elements(known -> 'presets') p where p ->> 0 = said #>> '{}') then return format('The release policy has %s for "preset", ${UNKNOWN}', said); end if;
  if json_typeof(v -> 'rules') <> 'object' then return '"rules" in the release policy must be a record.'; end if;
  bad := icd_governed.fields_error(v -> 'rules', array(select r ->> 0 from jsonb_array_elements(known -> 'rules') with ordinality q (r, n) order by n));
  if bad is not null then return bad; end if;
  for x in select r ->> 0 as rule, r -> 1 as can from jsonb_array_elements(known -> 'rules') with ordinality q (r, n) order by n loop
    said := v -> 'rules' -> x.rule;
    if json_typeof(said) <> 'string' or not known -> 'levels' ? (said #>> '{}') then return format('The release policy has %s for "%s", ${UNKNOWN}', said, x.rule); end if;
    if not x.can ? (said #>> '{}') then
      return format('The release policy has %s for "%s". It can only be %s.', said, x.rule, (select string_agg(format('"%s"', c), ' or ' order by n) from jsonb_array_elements_text(x.can) with ordinality q (c, n)));
    end if;
  end loop;
  if json_typeof(v -> 'files') <> 'array' then return '"files" in the release policy must be a list.'; end if;
  select f into said from json_array_elements(v -> 'files') with ordinality q (f, n) where json_typeof(f) <> 'string' or not known -> 'files' ? (f #>> '{}') order by n limit 1;
  if said is not null then return format('The release policy has %s for "files", ${UNKNOWN}', said); end if;
  said := v -> 'recheck';
  if json_typeof(said) not in ('null', 'object') then return '"recheck" in the release policy must be null or a record.'; end if;
  if json_typeof(said) = 'object' then
    bad := icd_governed.fields_error(said, '{version,sha256}');
    if bad is not null then return bad; end if;
    if json_typeof(said -> 'version') <> 'string' or length(said ->> 'version') > ${LIMITS.name} or not icd_governed.visible(said ->> 'version') then return '"version" in the release policy must be the version of the checker.'; end if;
    if json_typeof(said -> 'sha256') <> 'string' or said ->> 'sha256' !~ '^[0-9a-f]{64}$' then return '"sha256" in the release policy must be a SHA-256 in lower-case hex.'; end if;
  end if;
  -- The name of a preset says what its values are.
  select p into given from jsonb_array_elements(known -> 'presets') p where p ->> 0 = v ->> 'preset';
  if given is not null then
    select string_agg(format('"%s"', d.what), ', ' order by d.n) into bad from (
      select r ->> 0 as what, n from jsonb_array_elements(known -> 'rules') with ordinality q (r, n) where v -> 'rules' ->> (r ->> 0) <> given -> 1 ->> (r ->> 0)
      union all select 'files', 1000 where not ((v -> 'files')::jsonb @> (given -> 2) and (v -> 'files')::jsonb <@ (given -> 2))) d;
    if bad is not null then return format('The release policy names the preset %s but has other values in %s.', v -> 'preset', bad); end if;
  end if;
  return null;
end $$;

-- The record as it is kept, with the number of the rules: every field in one order, and each kind of file once.
create function icd_governed.policy_record(v json, no integer) returns json language sql immutable set search_path = pg_catalog, pg_temp as $$
  select json_build_object('form', ${POLICY_FORM}, 'number', no, 'preset', v -> 'preset',
    'rules', (select json_object_agg(r ->> 0, v -> 'rules' -> (r ->> 0) order by n) from jsonb_array_elements(icd_governed.shapes() -> 'policy' -> 'rules') with ordinality q (r, n)),
    'files', (select coalesce(json_agg(f order by n), '[]') from jsonb_array_elements_text(icd_governed.shapes() -> 'policy' -> 'files') with ordinality q (f, n) where (v -> 'files')::jsonb ? f),
    'recheck', case when json_typeof(v -> 'recheck') = 'object' then json_build_object('version', v -> 'recheck' -> 'version', 'sha256', v -> 'recheck' -> 'sha256') end)
$$;

-- What a release is judged by, and what the checksum of a policy is of. The same as effectivePolicy() in src/core/releasePolicy.ts: without
-- the number, and with the approvals that are asked for.
create function icd_governed.effective_policy(v json, roles text[], allow_self boolean) returns json language sql immutable set search_path = pg_catalog, pg_temp as $$
  select json_build_object('form', v -> 'form', 'preset', v -> 'preset', 'rules', v -> 'rules', 'files', v -> 'files', 'recheck', v -> 'recheck', 'approvals', to_json(roles), 'selfApproval', allow_self) where v is not null
$$;

-- A record with the fields of a second one behind its own. Nothing is added where there is no second one, so that the first stays to the letter.
create function icd_governed.joined(v json, more json) returns json language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case when more is null then v else (left(v::text, -1) || ',' || substr(more::text, 2))::json end
$$;`;
