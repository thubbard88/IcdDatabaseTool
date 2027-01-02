import { LIMITS, RECORD_PARTS, UNSEEN_SQL } from '../../core/stored/acts';
import { INSTANCE_KEYS, RELEASES, shapeOf, VALIDATION } from '../../core/stored/validate';
import { isOptional, STORED_KEYS } from '../checked';
import { TABLES } from '../postgresTables';
import type { Verb } from './common';
import { REPORT_SHAPES } from './evidence';
import { POLICY_DATA } from './policy';

/**
 * What does the server take? A record stays for good, so one that the workbench could not read would shut everybody out. The checks of
 * the program are here as data, with the functions that hold a value, a name or a whole project to them.
 */

/** As JSON, a line for each part. What is long and there more than once is written once, under "again", and `{ same: … }` leads to it. */
function once(shapes: Record<string, unknown>): string {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const seen = new Map<string, number>();
  const count = (v: unknown) => { if (isObj(v)) { const text = JSON.stringify(v); seen.set(text, (seen.get(text) ?? 0) + 1); } if (typeof v === 'object' && v !== null && (seen.get(JSON.stringify(v)) ?? 1) === 1) Object.values(v).forEach(count); };
  count(shapes);
  const names = new Map<string, string>();
  const again: Record<string, unknown> = {};
  const short = (v: unknown, top = false): unknown => {
    if (typeof v !== 'object' || v === null) return v;
    const text = JSON.stringify(v);
    const inside = () => (Array.isArray(v) ? v.map((x) => short(x)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, short(x, k === 'must' || k === 'may')])));
    if (top || Array.isArray(v) || text.length < 80 || (seen.get(text) ?? 0) < 2) return inside();
    if (!names.has(text)) { names.set(text, String(names.size + 1)); again[names.get(text)!] = inside(); }
    return { same: names.get(text) };
  };
  const parts = Object.entries(shapes).map(([k, v]) => [k, isObj(v) ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, short(x, k === 'parts')])) : v] as const);
  const lines = (of: Record<string, unknown>) => `{\n${Object.entries(of).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}`;
  return `{\n${[...parts, ['again', again] as const].map(([k, v]) => `${JSON.stringify(k)}: ${isObj(v) ? lines(v) : JSON.stringify(v)}`).join(',\n')}\n}`;
}
const listed = (key: string) => (shapeOf(key) as { list: unknown }).list;
/** The project keys whose shape a statement is held to, and which table holds what, as the checks of today have it. Form 5 takes these. Once a version with it is published they are written down in a file, as those of form 4 are, and the next form takes what the checks say then. */
export const SHAPES = once({
  closed: [...new Set([...RECORD_PARTS, 'releasePolicy'])], needed: STORED_KEYS.filter((k) => !isOptional(k)), design: INSTANCE_KEYS,
  tables: Object.fromEntries(Object.entries(TABLES).map(([k, { table, form }]) => [k, { table, form }])),
  parts: Object.fromEntries([...new Set([...STORED_KEYS, ...Object.keys(TABLES)])].filter((k) => k !== 'baselines').map((k) => [k, shapeOf(k)]).concat([['needs', { list: 'key' }]])),
  integration: { target: listed('targets'), signalBinding: listed('signalBindings'), configuration: listed('configurations'), symbolList: listed('symbolLists') },
  validation: VALIDATION, releases: RELEASES, policy: POLICY_DATA, reports: REPORT_SHAPES,
});

/** Whether the part `x` of a project can be read, and whether the row `x` of a table can, which holds the collection `t.key` in the form `t.form`. */
export const PART_READS = `case x.kind when 'value' then known -> 'parts' -> x.name is null and icd_governed.sound(x.value) or icd_governed.readable(x.value, known -> 'parts' -> x.name)
          else x.kind is not distinct from known -> 'tables' -> x.name ->> 'form' end`;
export const ROW_READS = `icd_governed.readable(case t.form when 'map' then json_build_object(x.record, x.data) when 'revised' then json_build_array(json_build_object('id', x.data -> 'of', 'revisions', json_build_array(x.data -> 'revision'))) else json_build_array(x.data) end, known -> 'parts' -> t.key)`;

/** The numbers a row of integration data may give as its format. */
const FORMAT_READS = (most: number) => `coalesce(x.data ->> 'format' ~ '^[1-9][0-9]{0,8}$' and json_typeof(x.data -> 'format') = 'number' and (x.data ->> 'format')::integer <= ${most} and icd_governed.sound(x.data), false)`;
const KIND_READS = `known -> 'integration' -> x.kind is null and icd_governed.sound(x.data) or x.data ->> 'id' is not distinct from x.id and icd_governed.readable(x.data, known -> 'integration' -> x.kind)`;
/** Whether a row of integration_records can be read. As with SHAPES_1, what form 1 says is never changed. */
export const INTEGRATION_READS_1 = `case x.kind
        when 'format' then ${FORMAT_READS(2)}
        else ${KIND_READS} end`;
/** Form 2 also takes lists of names (#339), and with them format 3. A list has a size and no field that is not known. */
export const INTEGRATION_READS_2 = `case x.kind
        when 'format' then x.id = 'integration' and ${FORMAT_READS(3)}
        when 'symbolList' then case when length(x.data::text) > ${LIMITS.list} or x.data ->> 'id' is distinct from x.id or not icd_governed.readable(x.data, known -> 'integration' -> x.kind) then false
          else x.data::jsonb - '{id,file,read,symbols}'::text[] = '{}' and not exists (select from json_array_elements(x.data -> 'symbols') s where s::jsonb - '{name,type,access}'::text[] <> '{}') end
        else ${KIND_READS} end`;

/** What holds for every value `v` that is kept, whatever it is: a key only once, as the sum would count both and the program takes the last, no number or text that the program could not hold, and nothing nested so deep that it could not take it apart. */
const SOUND = `v::text is json with unique keys and not jsonb_path_exists(v::jsonb, 'strict $.**{${LIMITS.depth} to last}')
    and not jsonb_path_exists(v::jsonb, '$.** ? (@.type() == "number" && (@ > 1.7976931348623157e308 || @ < -1.7976931348623157e308))')`;

/** The checks of the program, as data. */
export const SHAPE_DATA = (verb: Verb, shapes: string) => String.raw`${verb} function icd_governed.shapes() returns jsonb language sql immutable set search_path = pg_catalog, pg_temp as $$ select $shapes$
${shapes}
$shapes$::jsonb $$;`;

/** Looks through a whole project, before it is governed. */
export const UNREADABLE = (verb: Verb, reads: string) => String.raw`${verb} function icd_governed.unreadable(p bigint) returns text language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  known jsonb := icd_governed.shapes();
  t record;
  bad text;
begin
  select format('the part "%s" of the project', x.name) into bad from icd_workbench.project_parts x where x.project_id = p and not ${PART_READS} limit 1;
  if bad is not null then return bad; end if;
  for t in select k.key, k.value ->> 'table' as held, k.value ->> 'form' as form from jsonb_each(known -> 'tables') k order by k.key loop
    -- The name of a release is in its row twice. A place far out would leave no room before it for the next one.
    execute format($q$select x.record from icd_workbench.%I x cross join (select $2 as key, $3 as form) t cross join (select $4 as known) k where x.project_id = $1
      and not (abs(x.position) < 1e15 and case when t.key = 'baselines' then x.record is not distinct from x.data ->> 'label'
        and icd_governed.readable(x.data, known -> 'releases' -> case when json_typeof(x.data -> 'format') = 'number' and (x.data ->> 'format')::numeric >= 4 then 'now' else 'before' end) else ${ROW_READS} end) order by x.record limit 1$q$, t.held)
      into bad using p, t.key, t.form, known;
    if bad is not null then return format('the row "%s" of the table %s', bad, t.held); end if;
  end loop;
  select format('the row "%s" of the table integration_records', x.id) into bad from icd_workbench.integration_records x where x.project_id = p and not ${reads} limit 1;
  if bad is not null then return bad; end if;
  -- One that a release could name and would not find.
  select format('the row "%s" of the table dispositions', x.record) into bad from icd_workbench.dispositions x where x.project_id = p and (x.record is distinct from x.data ->> 'finding'
    or x.copy <> 0 and not exists (select from icd_workbench.dispositions y where y.project_id = p and y.record = x.record and y.copy = 0)) limit 1;
  if bad is not null then return bad; end if;
  bad := icd_governed.twice(p);
  return case when bad is not null then format('the LRU "%s", which is there twice, in the table devices', bad) end;
end $$;`;

/** What stands before the data of form 1. */
export const SHAPES_ARE = String.raw`-- What the workbench can read. A record stays for good, so one that it cannot read would shut everybody out.
-- This is made from the checks of the program itself (src/storage/validate.ts): what is taken here, the program opens.`;

/** `also`: what a later form can be asked beside the rest. */
const FITS = (verb: Verb, also = '') => String.raw`-- Whether a value has a shape. Has no path of its own, as that would be set again for each value: only functions that have one call it.
${verb} function icd_governed.fits(v jsonb, s jsonb) returns boolean language plpgsql immutable as $$
declare
  w jsonb;
begin
  if pg_catalog.jsonb_typeof(s) = 'string' then
    return case s #>> '{}' when 'any' then true when 'text' then pg_catalog.jsonb_typeof(v) = 'string' when 'key' then pg_catalog.jsonb_typeof(v) = 'string' and v <> '""'
      when 'number' then pg_catalog.jsonb_typeof(v) = 'number' when 'bool' then pg_catalog.jsonb_typeof(v) = 'boolean'
      when 'path' then pg_catalog.jsonb_typeof(v) is distinct from 'object' or coalesce(v -> 'unassigned', 'true') = 'true' and not (v -> 'unassigned' is not null and v -> 'frameId' is not null)
        and (v -> 'port' is null or v -> 'frameId' is not null and v -> 'subscriptionId' is not null) and (v -> 'frameId' is null or v -> 'subscriptionId' is null or v -> 'port' is not null)
      when 'subject' then pg_catalog.jsonb_typeof(v) is distinct from 'object' or case when v -> 'discreteId' is null then icd_governed.fits(v -> 'signalId', '"key"')
        else coalesce(v -> 'signalId', v -> 'subscriptionId', v -> 'frameId', v -> 'port', v -> 'unassigned') is null end${also}
    end is true;
  elsif s -> 'same' is not null then
    return icd_governed.fits(v, icd_governed.shapes() -> 'again' -> (s ->> 'same'));
  elsif s -> 'all' is not null then
    return not exists (select from pg_catalog.jsonb_array_elements(s -> 'all') x where not icd_governed.fits(v, x));
  elsif s -> 'when' is not null then
    w := s -> 'when';
    return icd_governed.fits(v, case when case
      when w = '"list"' then pg_catalog.jsonb_typeof(v) = 'array'
      when w -> 'text' is not null then v = w -> 'text'
      when pg_catalog.jsonb_typeof(v) is distinct from 'object' then false
      when w -> 'has' is not null then v -> (w ->> 'has') is not null
      else not exists (select from pg_catalog.jsonb_each_text(w -> 'like') x where (pg_catalog.jsonb_typeof(v -> x.key) = 'string' and v ->> x.key ~ x.value) is not true) end then s -> 'then' else s -> 'else' end);
  elsif v is null then return false;
  elsif s -> 'must' is not null then
    -- The plain ones are looked at in place: a call for each value takes several times as long.
    return pg_catalog.jsonb_typeof(v) = 'object' and not exists (
      select from (select v -> f.key as x, f.value as s from pg_catalog.jsonb_each(s -> 'must') f union all select v -> f.key, f.value from pg_catalog.jsonb_each(s -> 'may') f where v -> f.key is not null) f
      where case f.s when '"any"' then false when '"text"' then pg_catalog.jsonb_typeof(f.x) is distinct from 'string' when '"key"' then pg_catalog.jsonb_typeof(f.x) is distinct from 'string' or f.x = '""'
        when '"number"' then pg_catalog.jsonb_typeof(f.x) is distinct from 'number' when '"bool"' then pg_catalog.jsonb_typeof(f.x) is distinct from 'boolean' else not icd_governed.fits(f.x, f.s) end);
  elsif s -> 'list' is not null then
    if pg_catalog.jsonb_typeof(v) <> 'array' then return false; end if;
    return case when s -> 'list' in ('"text"', '"key"') then not exists (select from pg_catalog.jsonb_array_elements(v) x where pg_catalog.jsonb_typeof(x) <> 'string' or s -> 'list' = '"key"' and x = '""')
      else not exists (select from pg_catalog.jsonb_array_elements(v) x where not icd_governed.fits(x, s -> 'list')) end;
  elsif s -> 'map' is not null then
    if pg_catalog.jsonb_typeof(v) <> 'object' then return false; end if;
    return not exists (select from pg_catalog.jsonb_each(v) x where not icd_governed.fits(x.value, s -> 'map'));
  elsif s -> 'tuple' is not null then
    if pg_catalog.jsonb_typeof(v) <> 'array' then return false; end if;
    return pg_catalog.jsonb_array_length(v) = (s ->> 'tuple')::pg_catalog.int4 and not exists (select from pg_catalog.jsonb_array_elements(v) x where pg_catalog.jsonb_typeof(x) <> 'string');
  elsif s -> 'revised' is not null then
    if not icd_governed.fits(v, '{"must":{"id":"key","revisions":{"list":"any"}},"may":{}}') then return false; end if;
    return v -> 'revisions' <> '[]' and v - 'id' - 'revisions' = '{}' and icd_governed.fits(v -> 'revisions', pg_catalog.jsonb_build_object('list', s -> 'revised'));
  elsif s -> 'oneOf' is not null then return pg_catalog.jsonb_typeof(v) = 'string' and s -> 'oneOf' @> v;
  elsif s -> 'like' is not null then return pg_catalog.jsonb_typeof(v) = 'string' and v #>> '{}' ~ (s ->> 'like');
  elsif s -> 'is' is not null then return v = s -> 'is';
  end if;
  return false;
end $$;`;

/** From form 5 on: also what no shape by itself can say of a block of software, or of a type of one. The program has it in `ownParts` and `ownActions` of core/stored/validate.ts. */
export const FITS_5 = String.raw`-- Whether each part of a block of software, or of a type of one, has an ID that begins with that of what it is in, and each action of a chart
-- sets a port of its own block. It is called once for each of them, so unlike fits() it has a path of its own.
create function icd_governed.own_parts(v jsonb) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  with found (kind, id, start) as (
    select 'ICD-BLK-', x ->> 'id', (v ->> 'id') || '-P' from pg_catalog.jsonb_path_query(v, '$.ports[*]') x
    union all select 'ICD-BLK-', y ->> 'id', (x ->> 'id') || '-A' from pg_catalog.jsonb_path_query(v, '$.ports[*]') x cross join lateral pg_catalog.jsonb_path_query(x, '$.call.parameters[*]') y
    union all select 'ICD-BLK-', y ->> 'id', (x ->> 'id') || '-B' from pg_catalog.jsonb_path_query(v, '$.ports[*]') x cross join lateral pg_catalog.jsonb_path_query(x, '$.icd[*]') y
    union all select 'ICD-BLK-', x ->> 'id', (v ->> 'id') || '-S' from pg_catalog.jsonb_path_query(v, '$.chart.states[*]') x
${['entry', 'during', 'exit'].map((k) => `    union all select 'ICD-BLK-', z.id, z.start from pg_catalog.jsonb_path_query(v, '$.chart.states[*]') x cross join lateral pg_catalog.jsonb_path_query(x, '$.${k}[*]') y
      cross join lateral (values (y ->> 'id', (x ->> 'id') || '-A'), (y ->> 'port', (v ->> 'id') || '-P')) z (id, start)`).join('\n')}
    union all select 'ICD-BLK-', x ->> 'id', (v ->> 'id') || '-T' from pg_catalog.jsonb_path_query(v, '$.chart.transitions[*]') x
    union all select 'ICD-BLK-', x ->> 'id', (v ->> 'id') || '-E' from pg_catalog.jsonb_path_query(v, '$.logic.elements[*]') x
    union all select 'ICD-BTY-', x ->> 'id', (v ->> 'id') || '-M' from pg_catalog.jsonb_path_query(v, '$.members[*]') x
    union all select 'ICD-BTY-', x ->> 'id', (v ->> 'id') || '-V' from pg_catalog.jsonb_path_query(v, '$.values[*]') x)
  select not exists (select from found where kind = pg_catalog.left(v ->> 'id', 8)
    and (pg_catalog.left(id, pg_catalog.length(start)) = start and pg_catalog.substr(id, pg_catalog.length(start) + 1) ~ '^[0-9]{6}$') is not true)
$$;

${FITS('create or replace', `\n      when 'ownParts' then icd_governed.own_parts(v)`)}`;

/** The lists of a software model, which blocksInOrder() of core/stored/blocksInOrder.ts keeps by ID. */
const KEPT_BY_ID = ['$.blocks', ...['lrus', 'ports', 'ports[*].icd', 'ports[*].call.parameters', 'chart.states', 'chart.states[*].entry', 'chart.states[*].during', 'chart.states[*].exit', 'chart.transitions', 'logic.elements', 'lowLevel', 'highLevel'].map((x) => `$.blocks[*].${x}`),
  '$.blockTypes', '$.blockTypes[*].members', '$.blockTypes[*].values'];
/** From form 5 on. The sum of a design is over its text, so as with a number that is spelled in another way the program would find another one. */
export const UNORDERED = String.raw`-- Whether the software of a design is not as the workbench reads it: a list that is not in the order of its IDs, or an empty list of blocks or types.
create function icd_governed.unordered(design jsonb) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select design -> 'blocks' = '[]' is true or design -> 'blockTypes' = '[]' is true or exists (
    select from unnest('{${KEPT_BY_ID.map((x) => `"${x}"`).join(',')}}'::jsonpath[]) a (place) cross join lateral jsonb_path_query(design, a.place) l (held)
      cross join lateral (select y.id, lag(y.id) over (order by y.n) as before from (select coalesce(x ->> 'id', x #>> '{}'), n from jsonb_array_elements(case when jsonb_typeof(l.held) = 'array' then l.held else '[]' end) with ordinality z (x, n)) y (id, n)) w
    -- The program and the server order characters beyond the first 65536 in two ways, so those are left alone.
    where w.before collate "C" > w.id collate "C" and w.before || w.id !~ E'[\U00010000-\U0010FFFF]')
$$;`;

/** Whether a value can be read, and can be kept. */
export const READABLE = String.raw`${FITS('create')}

-- What holds for any value that is kept: a key only once, as the sum would count both and the program takes the last, no number or text
-- that the program could not hold, and no more than ${LIMITS.depth} levels, as from some thousand on the program could not take it apart.
create function icd_governed.sound(v json) returns boolean language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  return v is not null and ${SOUND};
exception when others then return false;
end $$;
-- Only for a refusal to say so.
create function icd_governed.too_deep(v json) returns boolean language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  return coalesce(jsonb_path_exists(v::jsonb, 'strict $.**{${LIMITS.depth} to last}'), false);
exception when statement_too_complex then return true; when others then return false;
end $$;
-- The same as sound(), and that it has its shape.
create function icd_governed.readable(v json, s jsonb) returns boolean language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  return v is not null and s is not null and ${SOUND} and icd_governed.fits(v::jsonb, s);
exception when others then return false;
end $$;

create function icd_governed.is_design(v json) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select icd_governed.readable(v, icd_governed.shapes() -> 'parts' -> 'committed')
$$;`;

/** Whether people can read a name and tell it from another. */
export const NAMES = String.raw`-- Text that people tell apart by looking at it: no control characters, no space but the plain one, nothing that is not seen. Letters of
-- two alphabets that look alike are not found out.
create function icd_governed.visible(t text) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(t, '') <> '' and t = btrim(t) and t !~ E'[${UNSEEN_SQL}]'
$$;
-- Text without a single character that people see.
create function icd_governed.blank(t text) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(regexp_replace(t, E'[ ${UNSEEN_SQL}]', '', 'g'), '') = ''
$$;
-- The same for two texts that are written differently and look the same: capitals, full-width letters, several spaces.
create function icd_governed.look(t text) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select lower(normalize(regexp_replace(btrim(t), ' +', ' ', 'g'), NFKC))
$$;
create function icd_governed.are_roles(roles text[]) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(cardinality(roles), 0) > 0 and cardinality(roles) <= ${LIMITS.roles} and not exists (select from unnest(roles) r where not icd_governed.visible(r) or length(r) > ${LIMITS.name}) and (select count(distinct icd_governed.look(r)) from unnest(roles) r) = cardinality(roles)
$$;`;

/** An LRU that is there twice. */
export const TWICE = String.raw`-- An LRU that is in the working copy twice. The workbench cannot tell which of the two is meant, and opens nothing.
create function icd_governed.twice(p bigint) returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select data ->> 'id' from icd_workbench.devices where project_id = p group by data ->> 'id' having count(*) > 1 limit 1
$$;`;

/** What stands before unreadable() in form 1. */
export const UNREADABLE_IS = String.raw`-- The first thing in a project that the workbench could not read, in words, or null. A record of an ordinary project can have been written
-- by anybody, and once the project is governed nobody could take it out again.`;
