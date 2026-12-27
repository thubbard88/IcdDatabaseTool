import type { Project } from './model/types';

/**
 * What most of the work on ports, connections and buses never reads. An edit of one of these leaves the rest of the project the
 * same objects, and so what was worked out from the rest.
 */
const ASIDE: ReadonlySet<string> = new Set<keyof Project>([
  'signals', 'mappings', 'subsystems', 'dispositions', 'targets', 'signalBindings', 'symbolLists', 'configurations', 'connectors', 'connectorTypes',
  'committed', 'commitDraft', 'history', 'baselines', 'approvals', 'approvalRecords', 'lastChanged', 'removedIds',
]);

interface View { project: Project; fields: Map<string, unknown>; asking: Project; readBy?: Project }
/** So many are looked through for one that fits: that on screen and those of the last edits. */
const KEEP = 4;
let recent: WeakRef<View>[] = [];
const views = new WeakMap<Project, View>();

/**
 * The project as a key for results that hardly ever rest on what ASIDE lists, and as what they are worked out from. Two versions
 * that differ in that alone get the same object, so what was kept by it stays (once.ts).
 *
 * Nobody has to say that a result does not rest on those lists: it is seen. The first who reads one of them here makes the object
 * that of the one version that asked, whose list it got, and every other version gets another object from then on. So
 * whatever is worked out has to be worked out from the object that is given here, and not from the project beside it, and before
 * the same is asked for another version.
 */
export function seenAlone(p: Project): Project {
  const known = views.get(p);
  if (known && (!known.readBy || known.readBy === p || known.project === p)) {
    if (known.project !== p) known.asking = p;
    return known.project;
  }
  const fields = new Map<string, unknown>(Object.entries(p).filter(([k, v]) => v !== undefined && !ASIDE.has(k)));
  const alive = recent.flatMap((x) => x.deref() ?? []);
  let own = alive.find((x) => !x.readBy && x.fields.size === fields.size && [...fields].every(([k, v]) => x.fields.get(k) === v));
  if (own) own.asking = p;
  else {
    const view: View = own = { project: Object.fromEntries(fields) as unknown as Project, fields, asking: p };
    // Also one that this version has not: another one may.
    for (const k of ASIDE) Object.defineProperty(view.project, k, { enumerable: true, get: () => { view.readBy ??= view.asking; return view.readBy[k as keyof Project]; } });
    views.set(view.project, view);
  }
  recent = [own, ...alive.filter((x) => x !== own)].slice(0, KEEP).map((x) => new WeakRef(x));
  views.set(p, own);
  return own.project;
}
