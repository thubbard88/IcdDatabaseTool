import type { Difference } from '../../../core/instances/consolidate';
import type { InstanceDesign, Setting } from '../../../core/instances/types';
import type { Layout, Requirement } from '../../../core/model/types';
import { list, plural } from '../../../core/routing';

/** What differs, and how, for a person to read. */

const WHAT: Record<string, string> = { address: 'Frame ID', priority: 'Priority', rateHz: 'Rate', jitterMs: 'Jitter', layout: 'Layout', payloadBytes: 'Payload size', code: 'Code settings', signalIds: 'Signals of a frame', encoding: 'Encoding', name: 'Name', label: 'Frame label' };
export const whatOf = (what: string) => WHAT[what] ?? what[0].toUpperCase() + what.slice(1);
export const SETTING: Record<Setting, string> = { address: 'frame ID', rate: 'rate', layout: 'layout' };
export const SETTING_NOTE: Record<Setting, string> = { address: 'Frame ID and priority', rate: 'Rate and jitter', layout: 'Layout, payload size and code settings' };

/** Three of them, and how many more there are. */
const some = (xs: string[]) => (xs.length > 3 ? list([...xs.slice(0, 3), `${xs.length - 3} more`]) : list(xs));

function layoutText(own: Layout | undefined, other: Layout | undefined): string {
  if (!own) return 'None';
  const known = new Set(other?.fields.map((f) => JSON.stringify(f)));
  const differ = own.fields.filter((f) => !known.has(JSON.stringify(f)));
  return differ.length ? some(differ.map((f) => `${f.name || f.tag} at ${own.unit} ${f.start}, length ${f.len}`)) : `${plural(own.fields.length, 'field')}, ${own.total} ${own.unit}s`;
}

function valueText(d: InstanceDesign, what: string, own: unknown, other: unknown): string {
  if (own === undefined || own === null || own === '') return 'None';
  if (what === 'rateHz') return `${own as number} Hz`;
  if (what === 'jitterMs') return `${own as number} ms`;
  if (what === 'payloadBytes') return plural(own as number, 'byte');
  if (what === 'layout') return layoutText(own as Layout, other as Layout | undefined);
  if (what === 'signals' || what === 'signalIds') {
    const [mine, theirs] = [own as string[], (other ?? []) as string[]];
    const only = mine.filter((id) => !theirs.includes(id)).map((id) => d.signals.find((s) => s.id === id)?.name ?? id);
    return `${plural(mine.length, 'signal')}${only.length ? `, only here ${some(only)}` : theirs.length === mine.length ? ', in another order' : ''}`;
  }
  if (what === 'requirements') { const xs = own as Requirement[]; return xs.length ? some(xs.map((r) => r.id)) : 'None'; }
  if (what === 'subsystem') return d.subsystems.find((s) => s.id === own)?.name ?? String(own);
  return typeof own === 'object' ? 'Not the same' : String(own);
}
/** The two values beside each other. An encoding is told by its frames. */
export const valuesOf = (d: InstanceDesign, x: Difference): [own: string, shared: string] =>
  (x.what === 'encoding' ? [Array.isArray(x.own) ? plural(x.own.length, 'frame') : 'Its own', ''] : [valueText(d, x.what, x.own, x.shared), valueText(d, x.what, x.shared, x.own)]);
