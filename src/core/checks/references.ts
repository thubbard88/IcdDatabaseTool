import { inputProblems } from '../inputProblems';
import { usesInstances } from '../instances/shown';
import { deviceById, list, messageById, retiredInUse } from '../routing';
import { referenceProblems, repeated } from '../stored/validate';
import { addressOf } from '../targets';
import { finding, rule } from './rule';

/** Whether records refer to what exists, hold values that can be, and agree with their definitions. */

/** As `referenceProblems` calls the roles of a message. */
const ROUTING_OF = 'Routing of ';

/** The other rules assume that records refer to records that exist, so this one comes first. */
export const reference = rule({
  id: 'reference', says: 'Every reference points to a record that exists',
  check: ({ p }) => {
    /** Who still subscribes to a message that is gone. The finding is the same one when one of them no longer does. */
    const readersOf = (item: string) => { const id = item.slice(ROUTING_OF.length); return item.startsWith(ROUTING_OF) && !messageById(p, id) ? Object.entries(p.roles[id] ?? {}).flatMap(([d, role]) => (role === 'S' && deviceById(p, d) ? [d] : [])) : []; };
    return { findings: referenceProblems(p).filter((x) => !(x.where === 'signals' && x.text.startsWith('More than one'))).map((x) => {
      const readers = x.where === 'routing' ? readersOf(x.item) : [];
      return finding('reference', `${x.item}/${x.key ?? x.text}`, {
        item: x.item, level: 'Error', ...(x.key === undefined ? {} : { evidence: x.key }), text: x.text + (readers.length ? ` ${list(readers)} ${readers.length === 1 ? 'is a receiver' : 'are receivers'} of it.` : ''), where: x.where, devices: readers,
        targets: [{ label: x.item, action: 'Open', screen: x.where, ...addressOf(p, x.where, x.item) }, ...readers.map((d) => ({ label: d, action: 'Open' as const, screen: 'devices' as const, param: d }))],
      });
    }) };
  },
});

/** The forms refuse these too. A project that holds one still opens, so that it can be put right. */
export const invalidInput = rule({
  id: 'invalid-input',
  check: ({ p }) => ({ findings: inputProblems(p).map((x) => finding('invalid-input', x.about, {
    item: x.item, record: x.record, level: 'Error', text: x.text, where: x.where, devices: x.devices, targets: [{ label: x.item, action: x.where === 'messages' ? 'Open frame' : 'Open', screen: x.where, param: x.param, target: x.target }],
  })) }),
});

export const uniqueSignal = rule({
  id: 'unique-signal', says: 'Signal names and IDs are unique',
  check: ({ p }) => {
    const active = p.signals.filter((s) => !s.retiredBy);
    // One that a library brought to replace another stands beside it, for as long as some LRUs are on the older revision.
    const replaced = new Set(active.flatMap((s) => s.replaces ?? []));
    return { findings: [...repeated(active.filter((s) => !replaced.has(s.id)).map((s) => s.name)), ...repeated(p.signals.map((s) => s.id))].map((x) => finding('unique-signal', x, { item: x, level: 'Error', text: 'Used by more than one signal.', where: 'signals', devices: [] })) };
  },
});

/** The forms refuse such a range, so it can only have come from the files. A retired signal cannot be changed any more. */
export const range = rule({
  id: 'range', says: 'No signal has a minimum above its maximum',
  check: ({ p }) => ({ findings: p.signals.filter((s) => !s.retiredBy && s.min !== undefined && s.max !== undefined && s.min > s.max).map((s) => finding('range', s.id, {
    item: s.name, level: 'Error', text: `The minimum, ${s.min}, is above the maximum, ${s.max}.`, where: 'signals', devices: [], targets: [{ label: s.name, action: 'Open', screen: 'signals', param: s.id }],
  })) }),
});

export const retiredSignal = rule({
  id: 'retired-signal', says: 'No message holds a retired signal',
  check: ({ p }) => ({ findings: retiredInUse(p).map(({ message: m, signal: s }) => finding('retired-signal', `${m.id}/${s.id}`, {
    item: m.name, level: 'Error', text: `Holds ${s.name} (${s.id}), which was retired in favour of ${s.retiredBy}.`, where: 'messages', devices: [],
    targets: [{ label: m.name, action: 'Open', screen: 'messages', param: m.id }, { label: `${s.name}, ${s.retiredBy}`, action: 'Open', screen: 'signals', param: s.retiredBy }],
  })) }),
});

/** What core/instances finds of shared records: only a project that uses them has any. */
export const instances = rule({
  id: 'instances', says: 'Definitions, descriptions and installed LRUs agree', needs: ['instances'],
  gives: ['publisher', 'interface', 'required-output', 'realization', 'sending-port', 'value', 'revision', 'input', 'sources', 'mapping', 'hardware', 'group', 'released', 'reference', 'record'].map((x) => `instance-${x}`),
  applies: ({ p }) => !!p.records && usesInstances(p.records),
  check: ({ instances: shown }) => {
    const findings = shown.filter((x) => !x.unassessed).map(({ rule: kind, about, ...x }) => finding(kind, about, x));
    return {
      findings, holds: findings.every((f) => f.level === 'Info'),
      unassessed: shown.filter((x) => x.unassessed).map((x) => ({ item: x.item, about: x.about, text: x.text, where: x.where, param: x.targets[0]?.param })),
    };
  },
});
