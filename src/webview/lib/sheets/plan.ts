import type { Project } from '../../../core/model/types';
import { storeProblems } from '../../../storage/storable';
import { same } from '../diff';
import type { PreviewConflict, PreviewNote, PreviewRow } from '../guided/importPreview';
import { withBusTypes } from '../../../core/protocols';
import { recordsBehind } from '../../../storage/records';
import { releasedChange } from '../instances/edit';
import { NOT_SUBSCRIBED, refusal, withoutUnavailable, type LeftOut } from '../subscribeGuard';
import { sheetOf } from './columns';
import type { FileRow } from './mapping';
import { Planner, type Choices, type OpenSpeed } from './planner';
import { buses, lrus, members, messages, ports, requirements, routing, signals, software, subsystems, types } from './planLogic';
import { paths } from './planInstalled';
import { definitions, interfaces } from './planShared';
import { bringBackUnsent, describedBefore, leaveDescribed, UNSENT, withoutUnsent, type KeptMessage } from './unsent';
import { analog, connectors, discretes, frames, transmissions } from './planPhysical';

export type { Choices } from './planner';

export interface Plan {
  /** The project as it would be. Still the one it was made from when nothing changes. */
  project: Project;
  rows: PreviewRow[];
  conflicts: PreviewConflict[];
  /** Columns of speeds that name no unit, each with its choice if one is made. */
  speeds: OpenSpeed[];
  notes: PreviewNote[];
  /** New revisions that come in as released, and by whom the file says. */
  released: { name: string; by: string }[];
  /** Messages of which the file does not say who sends them. They come in as message definitions. */
  unsent: KeptMessage[];
  /** What the project has and the file does not. */
  kept: string[];
  /** Why the outcome could not be stored. There should be none: every value was checked before. */
  faults: string[];
}

/** Works out what the rows of a file would make of the project. Changes nothing. */
export const planImport = (p: Project, rows: FileRow[], choices: Choices): Plan => withBusTypes(p.busTypes, () => {
  const plan = planned(p, rows, choices);
  // Only now is it known which messages have no sender.
  const described = describedBefore(p, plan.unsent);
  return described.size ? planned(p, rows, choices, described) : plan;
});

function planned(p: Project, rows: FileRow[], choices: Choices, described?: ReadonlyMap<string, string>): Plan {
  const pl = new Planner(p, rows, choices);
  if (described) leaveDescribed(pl, described);
  bringBackUnsent(pl);
  // In the order in which one needs the other.
  for (const step of [subsystems, signals, types, definitions, interfaces, buses, lrus, ports, messages, members, requirements, routing, transmissions, frames, paths, analog, software, connectors, discretes]) step(pl);
  // What a transmission of the file says of a message counts too, so this comes last.
  const { project: allowed, left } = withoutUnavailable(p, pl.q);
  const { project: sent, ids, kept: unsent } = withoutUnsent(p, allowed);
  const project = settled(p, sent);
  const wrong = project === p ? undefined : releasedChange(recordsBehind(p), recordsBehind(p), recordsBehind(project));
  return { project, rows: withLeftOut(pl, left).map((r) => (r.kind === MESSAGES && r.state === 'new' && ids.has(r.id ?? '') ? { ...r, details: [...r.details, { text: UNSENT }] } : r)), unsent, conflicts: pl.conflicts, speeds: [...pl.speeds.values()], notes: [...pl.notes, ...left.map((x) => ({ what: NOT_SUBSCRIBED, place: rowOf(pl, x)?.place ?? 'Routing', text: refusal(x) }))], released: pl.released, kept: pl.kept, faults: [...pl.faults, ...(wrong ? [wrong] : []), ...(project === p ? [] : storeProblems(project))] };
}

const MESSAGES = sheetOf('messages').name;
const rowOf = (pl: Planner, x: LeftOut) => pl.joining.get(`${x.messageId}|${x.device}`);

/** The rows, where one that would make subscriptions says which are left out. */
function withLeftOut(pl: Planner, left: LeftOut[]): PreviewRow[] {
  if (!left.length) return pl.told();
  const of = new Map<string, LeftOut[]>();
  for (const x of left) { const key = rowOf(pl, x)?.key; if (key !== undefined) of.set(key, [...(of.get(key) ?? []), x]); }
  const joining = [...pl.joining.values()];
  return pl.told().map((r) => {
    const mine = of.get(r.key);
    if (!mine) return r;
    // The others of the row are taken.
    const all = mine.length === joining.filter((x) => x.key === r.key).length;
    return { ...r, ...(all ? { state: 'out' as const } : {}), details: [...(all ? [] : r.details), ...mine.map((x) => ({ text: refusal(x) }))] };
  });
}

/** The project itself when nothing in it changed, so that no Undo step is made of an import that does nothing. Records are worked out for a project that has none yet, which is no change. */
function settled(before: Project, after: Project): Project {
  let changed = false;
  const out = { ...before } as Record<string, unknown>;
  for (const [k, v] of Object.entries(after)) if (!same(out[k], v) && !(out[k] === undefined && Array.isArray(v) && !v.length)) { out[k] = v; changed ||= k !== 'records' || !!before.records; }
  return changed ? (out as unknown as Project) : before;
}
