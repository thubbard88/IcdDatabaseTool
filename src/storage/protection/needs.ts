import type { Need } from '../newerForms';
import { POLICY_FROM, POLICY_NEED } from './policy';

/**
 * What does a project say by name that it holds? From form 7 on it has the list `needs`, so that a version which does not know one of the names
 * leaves the project alone. The server has to know a name to hold a project to it: whoever adds one shows what it is for, whoever stores that
 * adds the name, and no name is taken away again.
 */

/** From which form of the protection on the server takes a name. The compiler asks for each name that the workbench knows. */
export const NEEDS_TAKEN: Record<Need, number> = { [POLICY_NEED]: 4, sources: 4, 'supplier-source': 4 };

interface Held {
  /** The table a user writes it to, and what is so of its row `x`. */
  table: string; row: (x: string) => string;
  /** Where it is in a design as a whole, and in the list of changes of a commit, as paths of jsonpath. */
  design: string; changes: string;
}
/** What the names stand for, the same as `NEEDS` of storage/newerForms.ts has it. A release policy is not here, as only the server writes one. */
const HELD: Record<Exclude<Need, typeof POLICY_NEED>, Held> = {
  sources: { table: 'project_parts', row: (x) => `${x}.name = 'sourceNeeds'`, design: '$.sourceNeeds', changes: '$[*] ? (@.path[0] == "sourceNeeds")' },
  'supplier-source': {
    table: 'interface_revisions', row: (x) => `${x}.data -> 'revision' -> 'supplierSheets' is not null`, design: '$.interfaces[*].revisions[*].supplierSheets',
    changes: '$[*] ? (@.path[0] == "interfaces" && (@.path[4] == "supplierSheets" || exists (@.before.**.supplierSheets) || exists (@.after.**.supplierSheets)))',
  },
};
const ALL = Object.entries(HELD);
export const NAMES_IN = (value: string) => `json_array_elements_text(case when json_typeof(${value}) = 'array' then ${value} else '[]' end)`;
const SAYS = (more = '') => `exists (select from icd_workbench.project_parts y where y.project_id = p and y.name = 'needs' and json_typeof(y.value) = 'array'${more})`;

export const NEEDS = String.raw`-- The names for what a design and the changes of a commit hold.
create function icd_governed.asks(design jsonb, changes jsonb) returns text[] language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array_remove(array[
${ALL.map(([name, { design, changes }]) => `    case when jsonb_path_exists(design, '${design}') or jsonb_path_exists(changes, '${changes}') then '${name}' end`).join(',\n')}
  ], null)
$$;

-- Whether a record of the project holds what a name stands for: the committed design, a release or a commit.
create function icd_governed.recorded(p bigint, need text) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'committed' and need = any (icd_governed.asks(x.value::jsonb, null)))
    or exists (select from icd_workbench.baselines x where x.project_id = p and need = any (icd_governed.asks((x.data -> 'snapshot')::jsonb, null)))
    or exists (select from icd_workbench.history x where x.project_id = p and need = any (icd_governed.asks(null, (x.data -> 'changes')::jsonb)))
$$;

-- Whether a project holds what a name in "needs" stands for: in the working copy, in what is committed, in a release or in a commit. Null for a name that is not known here.
create function icd_governed.has_need(p bigint, need text) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select case need
    when '${POLICY_NEED}' then exists (select from icd_workbench.project_parts x where x.project_id = p and x.name = 'releasePolicy')
${ALL.map(([name, { table, row }]) => `    when '${name}' then exists (select from icd_workbench.${table} x where x.project_id = p and ${row('x')}) or icd_governed.recorded(p, need)`).join('\n')}
  end
$$;

-- When a transaction ends: a name that came has something that it stands for, and what needs a name has it. Without an argument it looks at the names.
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
    select json_agg(n order by o) into held from unnest(array[${Object.keys(NEEDS_TAKEN).map((n) => `'${n}'`).join(', ')}]) with ordinality x (n, o) where icd_governed.has_need(g.project_id, n);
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
export const NEEDS_LAST = [
  { name: 'needs_named', table: 'project_parts', when: `new.name = 'needs'`, says: '' },
  ...ALL.map(([name, { table, row }]) => ({ name: `needs_${name.replaceAll('-', '_')}`, table, when: row('new'), says: `'${name}'` })),
].map(({ name, table, when, says }) => `  drop trigger if exists ${name} on icd_workbench.${table};
  create constraint trigger ${name} after insert or update on icd_workbench.${table} deferrable initially deferred for each row when (current_user <> 'icd_owner' and ${when}) execute function icd_governed.needed(${says});\n`).join('');
