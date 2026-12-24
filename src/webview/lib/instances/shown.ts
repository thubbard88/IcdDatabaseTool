import { recordProblems } from '../../../storage/validate';
import { instanceFindings, type InstanceFinding } from './findings';
import type { InstanceDesign } from './types';

/** Whether a design has anything that one from before format 4 cannot have: an interface, another revision, or a definition that several messages use. */
export function usesInstances(d: Pick<InstanceDesign, 'interfaces' | 'definitions' | 'messages'>): boolean {
  return d.interfaces.length > 0 || d.definitions.some((x) => x.revisions.length !== 1) || new Set(d.messages.map((m) => m.definition)).size < d.messages.length;
}

export interface ShownFinding {
  rule: InstanceFinding['rule'] | 'record';
  level: 'Error' | 'Warning' | 'Info';
  item: string;
  text: string;
  where: 'messages' | 'devices' | 'signals';
}

/** The rules for definitions, interfaces and installations, as Checks shows them. None for a design without instances: the rules of before say all there is to say. */
export function shownFindings(d: InstanceDesign): ShownFinding[] {
  if (!usesInstances(d)) return [];
  const devices = new Set(d.devices.map((x) => x.id));
  const own = instanceFindings(d)
    // The rules for routing say these of every message.
    .filter((f) => f.rule !== 'publisher' && !(f.rule === 'realization' && f.level === 'Warning'))
    .map((f): ShownFinding => ({ ...f, level: f.level === 'Information' ? 'Info' : f.level, where: devices.has(f.item) || f.item.startsWith('ICD-IFC-') ? 'devices' : 'messages' }));
  return [...own, ...recordProblems(d).map((x): ShownFinding => ({ rule: 'record', level: 'Error', item: x.item, text: x.text, where: x.where === 'signals' || x.where === 'devices' ? x.where : 'messages' }))];
}
