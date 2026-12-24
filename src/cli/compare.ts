import { designOf } from '../storage/migrate';
import { stored } from '../storage/names';
import { compareDesigns, fieldOf, kindLabel, natureOf, shownOf, showValue } from '../webview/lib/changes';
import { changeId } from '../webview/lib/diff';
import { contentOf, impactOf, impactSummary, loadChange, marginChange } from '../webview/lib/impact';
import { plural } from '../webview/lib/routing';
import type { Design, Project } from '../webview/model/types';
import { deviceRef, designOfBaseline, findBaseline, type Opened } from './project';
import { byKey, compare, type Classes, type Result } from './result';

/** `diff` and `impact`: two versions of a design, as Changes and Baselines compare them. */

export const DIFF_CLASSES: Classes = { change: 'failing' };
export const IMPACT_CLASSES: Classes = { update: 'failing', unknown: 'unassessed' };

/** A side of a comparison: a baseline, the last commit, or the working copy. */
export interface Side { design: Design | Project; name: string }

/** A copy, because names.ts remembers what a record was called when it was last read, and here it is read in the names of the other side. */
const apart = (d: Design): Design => structuredClone(d);

/** `from` is looked up in the other folder when there is one. Without it, that folder's working copy, or else the last commit. */
export function sides(o: Opened, from: string | undefined, to: string | undefined, against?: Opened): { before: Side; after: Side } {
  const other = against ?? o;
  const place = against ? ` of ${against.folder}` : '';
  const baseline = (x: Opened, label: string, where: string): Side => { const { revision } = findBaseline(x, label); return { design: apart(designOfBaseline(x, label)), name: `baseline ${label}${revision ? `, ${revision}` : ''}${where}` }; };
  return {
    before: from !== undefined ? baseline(other, from, place) : against ? { design: apart(designOf(stored(against.project))), name: `working copy ${against.revision}${place}` } : { design: apart(o.project.committed), name: `last commit${o.project.history[0] ? `, ${o.project.history[0].rev}` : ''}` },
    after: to !== undefined ? baseline(o, to, '') : { design: o.project, name: `working copy ${o.revision}` },
  };
}

const itemsOf = ({ before, after }: ReturnType<typeof sides>) => compareDesigns(before.design, after.design);

export function diff(s: ReturnType<typeof sides>): Result {
  const items = itemsOf(s).sort(byKey);
  const changes = items.map((i) => ({
    key: i.key, collection: i.collection, id: i.id, name: i.name, kind: i.kind,
    changes: [...i.changes].sort((a, b) => compare(changeId(a), changeId(b))).map((c) => ({ path: c.path, nature: natureOf(c), before: c.before ?? null, after: c.after ?? null })),
  }));
  const values = items.reduce((n, i) => n + i.changes.length, 0);
  return {
    data: { from: s.before.name, to: s.after.name, items: changes, summary: { items: items.length, values } },
    text: [
      ...items.flatMap((i) => ['', `${i.kind} ${kindLabel(i.collection)} ${i.name} (${i.key})`, ...[...i.changes].sort((a, b) => compare(changeId(a), changeId(b))).map((c) => {
        const { before, after } = shownOf(c);
        const oneLine = (v: unknown) => showValue(v).replace(/\s+/g, ' ');
        return `  ${fieldOf(c)}: ${i.kind !== 'modified' ? oneLine(after ?? before) : `${oneLine(before) || 'none'} -> ${oneLine(after) || 'none'}`}`;
      })]),
      '', items.length ? `${plural(values, 'changed value')} in ${plural(items.length, 'record')}.` : 'No differences.',
    ],
    counts: { change: items.length },
  };
}

export function impact(o: Opened, s: ReturnType<typeof sides>): Result {
  const items = itemsOf(s);
  const found = impactOf(o.project, items, s.before.design, s.after.design);
  const rows = found.rows.map((r) => ({
    // Devices and realizations by their permanent IDs. A device that is gone from this version keeps its name.
    key: `impact:${r.role}/${deviceRef(o.project, r.device).id}/${r.signalId}/${r.messageId}/${r.realizationId ?? ''}`, action: r.action, route: r.route, role: r.role,
    device: deviceRef(o.project, r.device), signal: { id: r.signalId, name: r.signalName }, message: { id: r.messageId, name: r.messageName }, bus: r.bus ?? null, realization: r.realizationId ?? null,
    variable: r.variable ?? null, requirement: r.requirement ?? null, natures: [...r.natures].sort(compare), margin: marginChange(r), busLoad: loadChange(r), why: r.why, unknown: r.unknown ?? null,
  })).sort(byKey);
  const devices = found.devices.map((d) => ({ ...deviceRef(o.project, d.id), action: d.action })).sort((a, b) => compare(a.id, b.id));
  const count = (action: string) => rows.filter((r) => r.action === action).length;
  const unknown = count('Unknown') + found.untraced.length;
  return {
    data: {
      from: s.before.name, to: s.after.name, changed: items.map((i) => i.key).sort(compare), devices, rows, requirements: [...found.requirements].sort(compare), untraced: [...found.untraced].sort(compare),
      summary: { update: count('Update'), unknown, readOnly: count('Read only'), none: count('None') },
    },
    text: items.length ? ['', ...impactSummary(o.project, items, found, s.after.design === o.project ? contentOf(o.project) : s.after.name).trimEnd().split('\n')] : ['', 'No differences, so nothing is affected.'],
    counts: { update: count('Update'), unknown },
  };
}
