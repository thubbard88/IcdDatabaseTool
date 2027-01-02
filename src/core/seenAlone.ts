import type { Project } from './model/types';

/**
 * What most of the work on ports, connections and buses never reads. An edit of one of these leaves the rest of the project the
 * same objects, and so what was worked out from the rest.
 */
const ASIDE: ReadonlySet<string> = new Set<keyof Project>([
  'signals', 'mappings', 'subsystems', 'dispositions', 'targets', 'signalBindings', 'symbolLists', 'configurations', 'connectors', 'connectorTypes', 'sourceNeeds', 'blocks', 'blockTypes', 'blockPlaces', 'blockSettings',
  'committed', 'commitDraft', 'history', 'baselines', 'approvals', 'approvalRecords', 'lastChanged', 'removedIds',
]);

interface View {
  project: Project;
  fields: Map<string, unknown>;
  /** The version that is being worked on, while something is. */
  asking?: Project;
  readBy?: Project;
}
/** So many are looked through for one that fits: that on screen and those of the last edits. */
const KEEP = 4;
let recent: WeakRef<View>[] = [];
const views = new WeakMap<Project, View>();

function viewOf(p: Project): View {
  const known = views.get(p);
  if (known && (!known.readBy || known.readBy === p || known.project === p)) return known;
  const fields = new Map<string, unknown>(Object.entries(p).filter(([k, v]) => v !== undefined && !ASIDE.has(k)));
  const alive = recent.flatMap((x) => x.deref() ?? []);
  let own = alive.find((x) => !x.readBy && x.fields.size === fields.size && [...fields].every(([k, v]) => x.fields.get(k) === v));
  if (!own) {
    const view: View = own = { project: Object.fromEntries(fields) as unknown as Project, fields };
    // Also one that this version has not: another one may.
    for (const k of ASIDE) Object.defineProperty(view.project, k, { enumerable: true, get: () => read(view, k as keyof Project) });
    views.set(view.project, view);
  }
  recent = [own, ...alive.filter((x) => x !== own)].slice(0, KEEP).map((x) => new WeakRef(x));
  views.set(p, own);
  return own;
}

function read(view: View, k: keyof Project): unknown {
  const { asking, readBy = asking } = view;
  // It is not known whose list is meant, and that of another version would give an old result.
  if (!asking || asking !== readBy) throw new Error(`"${k}" of a project was read outside of the work that seenAlone gave it to.`);
  view.readBy = asking;
  return asking[k];
}

/**
 * Makes a function that works on a project so that what it keeps by it (once.ts) stays when an edit changes only what ASIDE
 * lists. It gets, in place of the project, an object that is the same for all versions that differ in that alone.
 *
 * Nobody has to say that the work does not rest on those lists: it is seen. The first who reads one of them makes the object
 * that of the version being worked on, and every other version gets another object from then on. A field that is new in the
 * model tells versions apart until somebody puts it in ASIDE.
 *
 * The work cannot reach the project itself, only what it is given beside it: what it keeps has to be kept by that too. To
 * read one of the lists later, as after an `await` or in a function that is handed out, is an error.
 */
export const seenAlone = <A extends unknown[], T>(work: (p: Project, ...beside: A) => T) => (project: Project, ...beside: A): T => {
  const view = viewOf(project);
  // Asked from within such work.
  if (view.project === project) return work(project, ...beside);
  const was = view.asking;
  view.asking = project;
  try { return work(view.project, ...beside); } finally { view.asking = was; }
};
