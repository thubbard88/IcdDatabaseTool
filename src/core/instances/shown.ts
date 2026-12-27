import { recordProblems } from '../stored/validate';
import type { Project } from '../model/types';
import type { Finding, FindingTarget } from '../checks/types';
import { messageById } from '../lookup';
import { messageText } from '../sources';
import { instanceFindings, type InstanceFinding } from './findings';
import type { InstanceDesign } from './types';
import { wireAt } from '../expected/shown';

/** Whether a design has anything that one from before format 4 cannot have: an interface, another revision, or a definition that several messages use. */
export function usesInstances(d: Pick<InstanceDesign, 'interfaces' | 'definitions' | 'messages'>): boolean {
  return d.interfaces.length > 0 || d.definitions.some((x) => x.revisions.length !== 1) || new Set(d.messages.map((m) => m.definition)).size < d.messages.length;
}

export type ShownFinding = Pick<Finding, 'item' | 'level' | 'text' | 'where' | 'devices' | 'wire'> & { rule: string; about: string; evidence?: string; targets: FindingTarget[]; unassessed?: true };

/** The screen where each is put right. */
const WHERE: Record<InstanceFinding['rule'], 'messages' | 'devices' | 'routing' | 'software'> = {
  publisher: 'routing', interface: 'messages', 'required output': 'devices', realization: 'messages', 'sending port': 'messages', value: 'messages', revision: 'messages',
  input: 'devices', sources: 'routing', mapping: 'software', hardware: 'devices', group: 'devices', released: 'messages', reference: 'messages',
};

/** The name of the rule of a finding here. */
const kindOf = (rule: InstanceFinding['rule']) => `instance-${rule.replace(/ /g, '-')}`;
/** Every kind that `shownFindings` gives. WHERE has every rule, or the type check fails. */
export const INSTANCE_KINDS: readonly string[] = [...(Object.keys(WHERE) as InstanceFinding['rule'][]).map(kindOf), 'instance-record'];

/**
 * The rules for definitions, interfaces and installations, as Checks, Health and the side bar show them. None for a
 * design without instances: the rules of before say all there is to say. `p` is the project on screen, and `d` its design.
 */
export function shownFindings(p: Project, d: InstanceDesign): ShownFinding[] {
  if (!usesInstances(d)) return [];
  const names = new Map(p.devices.map((x) => [x.uid ?? x.id, x.id]));
  const own = instanceFindings(d).filter((f) => !f.known).map((f): ShownFinding => {
    const devices = (f.devices ?? []).flatMap((id) => names.get(id) ?? []);
    const described = f.description === undefined ? undefined : d.interfaces.flatMap((x) => x.revisions.flatMap((r) => (r.id === f.description ? [{ x, r }] : [])))[0];
    if (described) {
      const item = `${described.r.name} ${described.r.label}`;
      return { rule: kindOf(f.rule), about: f.about, evidence: f.evidence ?? f.about, level: f.level === 'Information' ? 'Info' : f.level, text: f.text, where: 'descriptions', devices, item, targets: [{ label: item, action: 'Open', screen: 'descriptions', target: { interface: described.x.id, revision: described.r.id, tab: 'ports' } }] };
    }
    const message = messageById(p, f.message ?? '');
    // An LRU that lacks something is what to look at, and not one of the messages.
    const where = f.rule === 'released' || f.rule === 'reference' ? (message ? 'messages' : devices.length ? (d.mappings.some((m) => m.subscriptionId === f.item) ? 'software' : 'devices') : 'messages') : WHERE[f.rule];
    const byDevice = where === 'devices' || where === 'software';
    const item = byDevice ? devices[0] ?? f.item : f.realization ?? (message ? messageText(p, message) : f.item);
    const targets = byDevice ? devices.map((x): FindingTarget => ({ label: x, action: 'Open', screen: where, param: x, ...(where === 'software' && f.rule === 'reference' ? { target: { show: 'lost' } } : {}) }))
      : [{
        label: item, action: where === 'routing' ? 'Inspect route' : f.frame ? 'Open frame' : 'Open', screen: where, param: message?.id,
        ...(where === 'routing' && devices[0] ? { target: { receiver: devices[0] } } : f.realization ? { target: { realization: f.realization, ...(f.frame ? { frame: f.frame } : {}) } } : {}),
      } satisfies FindingTarget];
    const wire = f.wire === undefined ? undefined : wireAt(p, devices[0] ?? '', f.message ?? '', f.wire);
    return {
      ...(wire ? { wire } : {}),
      ...(f.unassessed ? { unassessed: true as const } : {}),
      rule: kindOf(f.rule), about: f.about, evidence: f.evidence ?? f.about, level: f.level === 'Information' ? 'Info' : f.level, text: f.text, where, devices,
      item, targets: targets.length ? targets : [{ label: item, action: 'Open', screen: where }],
    };
  });
  return [...own, ...recordProblems(d).map((x): ShownFinding => ({ rule: 'instance-record', about: `${x.item}/${x.text}`, level: 'Error', item: x.item, text: x.text, where: x.where, devices: [], targets: [{ label: x.item, action: 'Open', screen: x.where }] }))];
}
