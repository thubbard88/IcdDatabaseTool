import type { Project } from '../../core/model/types';
import type { Need } from '../newerForms';
import type { Verb } from './common';
import { POLICY_FROM, POLICY_NEED } from './policy';

/**
 * What does a project say by name that it holds? From form 7 on it has the list `needs`, so that a version which does not know one of the names
 * leaves the project alone. The server has to know a name to hold a project to it: whoever adds one shows what it is for, whoever stores that
 * adds the name, and no name is taken away again.
 */

/** From which form of the protection on the server takes a name. In an older one it is refused, in words. The compiler asks for each name that the workbench knows. */
export const NEEDS_TAKEN: Record<Need, number> = { [POLICY_NEED]: 4, sources: 4, 'supplier-source': 4, 'shared-hardware': 4, 'software-blocks': 5 };
/** What form 4 knows. Databases have it, so a name that comes later is never put in here. */
const IN_FORM_4 = [POLICY_NEED, 'sources', 'supplier-source', 'shared-hardware'] as const satisfies readonly Need[];
const IN_FORM_5 = [...IN_FORM_4, 'software-blocks'] as const satisfies readonly Need[];
/** The parts of a project that are software as blocks. */
const BLOCK_PARTS = ['blocks', 'blockTypes', 'blockPlaces', 'blockSettings'] satisfies (keyof Project)[];
/** What is in each of them when it says something. The workbench does not store one that is empty, so that one needs no name. */
const SAID_IN: Record<(typeof BLOCK_PARTS)[number], string> = { blocks: '[*]', blockTypes: '[*]', blockPlaces: '[*].at.*', blockSettings: '.*' };
/** Those that are beside the design: where a block is drawn, and where files are. They are in no commit, so whoever writes them is no author of the design. */
export const BESIDE_DESIGN = ['blockPlaces', 'blockSettings'] satisfies (typeof BLOCK_PARTS)[number][];

interface Held {
  /** The tables a user writes it to, and what is so of a row `x` of each. */
  places: { table: string; row: (x: string) => string }[];
  /** Where it is in a design as a whole, and in the list of changes of a commit, as paths of jsonpath. */
  design: string; changes: string;
}
/** What says that something is of a description (#408). */
const USES = ['hardware', 'use', 'sourceUse', 'receiverUse', 'fromWire', 'toWire'];
/** What the names stand for, the same as `NEEDS` of storage/newerForms.ts has it. A release policy is not here, as only the server writes one. */
const HELD: Record<Exclude<Need, typeof POLICY_NEED>, Held> = {
  sources: { places: [{ table: 'project_parts', row: (x) => `${x}.name = 'sourceNeeds'` }], design: '$.sourceNeeds', changes: '$[*] ? (@.path[0] == "sourceNeeds")' },
  'supplier-source': {
    places: [{ table: 'interface_revisions', row: (x) => `${x}.data -> 'revision' -> 'supplierSheets' is not null` }], design: '$.interfaces[*].revisions[*].supplierSheets',
    changes: '$[*] ? (@.path[0] == "interfaces" && (@.path[4] == "supplierSheets" || exists (@.before.**.supplierSheets) || exists (@.after.**.supplierSheets)))',
  },
  // The hardware of a description, and each record of an LRU that has its values from there.
  'shared-hardware': {
    places: [
      { table: 'interface_revisions', row: (x) => `${x}.data -> 'revision' -> 'hardware' is not null` },
      { table: 'connectors', row: (x) => `${x}.data -> 'use' is not null` },
      { table: 'discrete_links', row: (x) => `jsonb_path_exists(${x}.data::jsonb, '$ ? (exists (@.sourceUse) || exists (@.receiverUse) || exists (@.discretes[*].fromWire) || exists (@.discretes[*].toWire))')` },
      { table: 'realizations', row: (x) => `jsonb_path_exists(${x}.data::jsonb, '$.channels[*] ? (exists (@.source.use) || exists (@.receivers[*].use))')` },
    ],
    design: `$ ? (${['interfaces[*].revisions[*].hardware', 'connectors[*].use', 'discreteLinks[*].sourceUse', 'discreteLinks[*].receiverUse', 'discreteLinks[*].discretes[*].fromWire', 'discreteLinks[*].discretes[*].toWire', 'realizations[*].channels[*].source.use', 'realizations[*].channels[*].receivers[*].use'].map((x) => `exists (@.${x})`).join(' || ')})`,
    changes: `$[*] ? (@.path[0] == "connectors" && (@.path[2] == "use" || exists (@.before.use) || exists (@.after.use) || exists (@.before[*].use) || exists (@.after[*].use)) || (@.path[0] == "interfaces" || @.path[0] == "discreteLinks" || @.path[0] == "realizations") && (${USES.map((k) => `exists (@.path[2 to last] ? (@ == "${k}"))`).join(' || ')} || ${USES.flatMap((k) => [`exists (@.before.**.${k})`, `exists (@.after.**.${k})`]).join(' || ')}))`,
  },
  // Software as blocks (#428). Two of the four parts are beside the design, so no commit of the program holds those, but one that somebody puts together could.
  'software-blocks': {
    places: [{ table: 'project_parts', row: (x) => `case ${x}.name ${BLOCK_PARTS.map((k) => `when '${k}' then jsonb_path_exists(${x}.value::jsonb, '$${SAID_IN[k]}')`).join(' ')} end` }],
    design: `$ ? (${BLOCK_PARTS.map((k) => `exists (@.${k}${SAID_IN[k]})`).join(' || ')})`, changes: `$[*] ? (${BLOCK_PARTS.map((k) => `@.path[0] == "${k}"`).join(' || ')})`,
  },
};
/** What a form knows: the names, and what each but the release policy stands for. */
interface Names { names: readonly Need[]; held: [string, Held][] }
const namesOf = (names: readonly Need[]): Names => ({ names, held: names.flatMap((n) => (n === POLICY_NEED ? [] : [[n, HELD[n]] as [string, Held]])) });
const OF_4 = namesOf(IN_FORM_4);
const OF_5 = namesOf(IN_FORM_5);
const listed = ({ names }: Names) => names.map((n) => `'${n}'`).join(', ');
export const NAMES_IN = (value: string) => `json_array_elements_text(case when json_typeof(${value}) = 'array' then ${value} else '[]' end)`;
const SAYS = (more = '', p = 'p') => `exists (select from icd_workbench.project_parts y where y.project_id = ${p} and y.name = 'needs' and json_typeof(y.value) = 'array'${more})`;

const ASKS = (verb: Verb, { held }: Names) => String.raw`-- The names for what a design and the changes of a commit hold.
${verb} function icd_governed.asks(design jsonb, changes jsonb) returns text[] language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array_remove(array[
${held.map(([name, { design, changes }]) => `    case when jsonb_path_exists(design, '${design}') or jsonb_path_exists(changes, '${changes}') then '${name}' end`).join(',\n')}
  ], null)
$$;`;
const RECORDED = String.raw`-- Whether a record of the project holds what a name stands for: the committed design, a release or a commit.
create function icd_governed.recorded(p bigint, need text) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'committed' and need = any (icd_governed.asks(x.value::jsonb, null)))
    or exists (select from icd_workbench.baselines x where x.project_id = p and need = any (icd_governed.asks((x.data -> 'snapshot')::jsonb, null)))
    or exists (select from icd_workbench.history x where x.project_id = p and need = any (icd_governed.asks(null, (x.data -> 'changes')::jsonb)))
$$;`;
/**
 * Each element of a logic block that comes after the first version with blocks has a name of its own, `logic-element-<kind>`. Form 5 takes them
 * all, as the shape of what is stored stays the same. It holds a name to an element of that kind. It cannot ask for the name, as it does not
 * know which elements are new: one without its name opens, and is an error in Checks.
 */
const ELEMENT = 'logic-element-';
const OF_KIND = '? (@.kind == $k)';
const IN_BLOCKS = `[*].logic.elements[*] ${OF_KIND}`;
const IN_CHANGES = `$[*] ? (@.path[0] == "blocks" && (${['before', 'after'].map((x) => `exists (@.${x}.**.elements[*] ${OF_KIND})`).join(' || ')} || exists (@.path[*] ? (@ == "elements")) && (${['before', 'after'].map((x) => `exists (@.${x}[*] ${OF_KIND}) || @.path[last] == "kind" && @.${x} == $k`).join(' || ')})))`;
const ELEMENTS = (() => {
  const has = (value: string, path: string) => `jsonb_path_exists(${value}, '${path}', jsonb_build_object('k', substr(need, ${ELEMENT.length + 1})))`;
  return `
    else case when need like '${ELEMENT}_%' then exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'blocks' and ${has('x.value::jsonb', `$${IN_BLOCKS}`)})
      or exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'committed' and ${has('x.value::jsonb', `$.blocks${IN_BLOCKS}`)})
      or exists (select from icd_workbench.baselines x where x.project_id = p and ${has(`(x.data -> 'snapshot')::jsonb`, `$.blocks${IN_BLOCKS}`)})
      or exists (select from icd_workbench.history x where x.project_id = p and ${has(`(x.data -> 'changes')::jsonb`, IN_CHANGES)}) end`;
})();
const HAS_NEED = (verb: Verb, { held }: Names, also = '') => String.raw`-- Whether a project holds what a name in "needs" stands for: in the working copy, in what is committed, in a release or in a commit. Null for a name that is not known here.
${verb} function icd_governed.has_need(p bigint, need text) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select case need
    when '${POLICY_NEED}' then exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'releasePolicy')
${held.map(([name, { places }]) => `    when '${name}' then ${places.map(({ table, row }) => `exists (select from icd_workbench.${table} x where x.project_id = p and ${row('x')})`).join('\n      or ')} or icd_governed.recorded(p, need)`).join('\n')}${also}
  end
$$;`;
const NEEDED = String.raw`-- When a transaction ends: a name that came has something that it stands for, and what needs a name has it. Without an argument it looks at the names.
create function icd_governed.needed() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  p bigint := new.project_id;
  bad text;
begin
  if not exists (select from icd_governed.projects g where g.project_id = p) then return null; end if;
  if tg_nargs = 0 then
    select n into bad from ${NAMES_IN('new.value')} n where icd_governed.has_need(p, n) is false
      and (tg_op = 'INSERT' or not (old.project_id = p and old.name = 'needs' and json_typeof(old.value) = 'array' and old.value::jsonb ? n)) limit 1;
    if bad is not null then raise exception 'The project says that it needs "%", and holds nothing of that.', bad using errcode = '22023'; end if;
  elsif not ${SAYS(' and y.value::jsonb ? tg_argv[0]')} then
    raise exception 'The project holds something that earlier versions of ICD Workbench do not know, and does not say so. It needs the name "%".', tg_argv[0] using errcode = '22023';
  end if;
  if not exists (select from icd_workbench.projects w where w.id = p and w.format % 1000 >= ${POLICY_FROM}) then
    raise exception 'A project that says what it needs has the form ${POLICY_FROM}.' using errcode = '22023';
  end if;
  return null;
end $$;`;
export const NEEDS = [ASKS('create', OF_4), RECORDED, HAS_NEED('create', OF_4), NEEDED].join('\n\n');
/** Form 5 knows one name more, and those of elements of logic. */
export const NEEDS_5 = [ASKS('create or replace', OF_5), HAS_NEED('create or replace', OF_5, ELEMENTS)].join('\n\n');

/**
 * For the projects that are governed already when form 4 comes. No form before looked at the names, so the list is made from what is there.
 * It stands before protect(), as the triggers of a user are off meanwhile.
 */
export const NEEDS_FIRST = String.raw`do $$
declare
  g record;
  held json;
begin
  alter table icd_workbench.project_parts disable trigger user;
  alter table icd_workbench.projects disable trigger user;
  for g in select project_id from icd_governed.projects order by project_id loop
    select json_agg(n order by o) into held from unnest(array[${listed(OF_4)}]) with ordinality x (n, o) where icd_governed.has_need(g.project_id, n);
    if held is null then
      delete from icd_workbench.project_parts where project_id = g.project_id and name = 'needs';
    else
      perform icd_governed.put_part(g.project_id, 'needs', held);
      update icd_workbench.projects set format = format - format % 1000 + ${POLICY_FROM} where id = g.project_id and format % 1000 < ${POLICY_FROM};
    end if;
  end loop;
  alter table icd_workbench.project_parts enable trigger user;
  alter table icd_workbench.projects enable trigger user;
end $$;`;

/** The same when form 5 comes, of which a project can hold something only where SQL put it there. The names that it has stay, as the server held them already. */
export const NEEDS_FIRST_5 = String.raw`do $$
declare
  g record;
begin
  alter table icd_workbench.project_parts disable trigger user;
  alter table icd_workbench.projects disable trigger user;
  for g in select project_id as p from icd_governed.projects order by project_id loop
    if icd_governed.has_need(g.p, 'software-blocks') and not ${SAYS(` and y.value::jsonb ? 'software-blocks'`, 'g.p')} then
      perform icd_governed.put_part(g.p, 'needs', (select json_agg(n order by o) from (select n, o from icd_workbench.project_parts x cross join lateral ${NAMES_IN('x.value')} with ordinality y (n, o) where x.project_id = g.p and x.name = 'needs'
        union all select 'software-blocks', 1000000) x));
      update icd_workbench.projects set format = format - format % 1000 + ${POLICY_FROM} where id = g.p and format % 1000 < ${POLICY_FROM};
    end if;
  end loop;
  alter table icd_workbench.project_parts enable trigger user;
  alter table icd_workbench.projects enable trigger user;
end $$;`;

/** In govern(): what the project holds and does not say yet is said from here on. The names that it has stay. */
const ALSO = (known: Names) => `  select json_agg(n order by o) into held from (select n, o from icd_workbench.project_parts x cross join lateral ${NAMES_IN('x.value')} with ordinality y (n, o) where x.project_id = p and x.name = 'needs'
    union all select n, 1000000 + o from unnest(array[${listed(known)}]) with ordinality y (n, o) where icd_governed.has_need(p, n) and not ${SAYS(' and y.value::jsonb ? n')}) x;
  if held is not null then
    perform icd_governed.put_part(p, 'needs', held);
    update icd_workbench.projects set format = ${POLICY_FROM} where id = p and format < ${POLICY_FROM};
  end if;
`;

export const NEEDS_ALSO = ALSO(OF_4);
export const NEEDS_ALSO_5 = ALSO(OF_5);

/** In wrote(), of the parts of a project: from form 7 on it says by name what is in it, and does not open without that. A name stays, and one that is not known here does not come. */
export const WROTE_NEEDS = `      if exists (select from icd_workbench.projects w where w.id = p and w.format % 1000 >= ${POLICY_FROM}) and not ${SAYS()} then
        raise exception 'ICD Workbench could not open the project without its part %.', 'needs' using errcode = '22023';
      end if;
      if tg_op <> 'INSERT' then
        select n into bad from changed x cross join lateral ${NAMES_IN('x.value')} n where x.project_id = p and x.name = 'needs' and not ${SAYS(' and y.value::jsonb ? n')} limit 1;
        if bad is not null then raise exception 'The project keeps the name "%" in what it needs, as what that stands for may still be asked for.', bad using errcode = '22023'; end if;
      end if;
      if tg_op = 'INSERT' then
        select n into bad from arrived x cross join lateral ${NAMES_IN('x.value')} n where x.project_id = p and x.name = 'needs' and icd_governed.has_need(p, n) is null limit 1;
      elsif tg_op = 'UPDATE' then
        select n into bad from arrived x cross join lateral ${NAMES_IN('x.value')} n where x.project_id = p and x.name = 'needs' and icd_governed.has_need(p, n) is null
          and not exists (select from changed c where c.project_id = p and c.name = 'needs' and json_typeof(c.value) = 'array' and c.value::jsonb ? n) limit 1;
      end if;
      if bad is not null then raise exception 'The project would hold "%", made by a newer version of ICD Workbench. The protection of this database does not know what that is, so it does not take it.', bad using errcode = '22023'; end if;
`;

/** In commit(): what is recorded is not looked at when the transaction ends, so it is held to its names here. */
export const COMMIT_ASKS = `      when exists (select from unnest(icd_governed.asks(content::jsonb, (history_record -> 'changes')::jsonb)) n where not ${SAYS(' and y.value::jsonb ? n')}) then 'The commit holds something that earlier versions of ICD Workbench do not know, and the project does not say so in what it needs.'\n`;

/** A step of protect(). Such a trigger cannot be replaced, only made again. */
const LAST = ({ held }: Names) => [
  { name: 'needs_named', table: 'project_parts', when: `new.name = 'needs'`, says: '' },
  ...held.flatMap(([name, { places }]) => places.map(({ table, row }) => ({ name: `needs_${name.replaceAll('-', '_')}`, table, when: row('new'), says: `'${name}'` }))),
].map(({ name, table, when, says }) => `  drop trigger if exists ${name} on icd_workbench.${table};
  create constraint trigger ${name} after insert or update on icd_workbench.${table} deferrable initially deferred for each row when (current_user <> 'icd_owner' and ${when}) execute function icd_governed.needed(${says});\n`).join('');
export const NEEDS_LAST = LAST(OF_4);
export const NEEDS_LAST_5 = LAST(OF_5);
