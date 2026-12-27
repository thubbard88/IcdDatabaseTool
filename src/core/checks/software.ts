import type { Project } from '../model/types';
import { allTargets, BUILT_IN_TARGETS } from '../bindings/data';
import { signalBindingsOf } from '../bindings/bound';
import { bindingsInUse } from '../bindings/follow';
import { placeRecords } from '../bindings/paths';
import { builtHeader, codegenBuses, frameNames, sameInCode, sameInCodeText } from '../codegen';
import { codeNameFaults, enumClashes } from '../codeNameChecks';
import { counted, countsPaths, pathCover } from '../coverage';
import { signalVariables } from '../discreteVariables';
import { messagesAt } from '../lookup';
import { screenOf } from '../protocols';
import { deviceById, list, plural, signalById } from '../routing';
import { realizationText } from '../sources';
import { finding, rule, toFrame } from './rule';
import type { Finding, FindingTarget } from './types';

/** Names in code, the generated headers, and the variables of flight software. */

/** An error, as no header can be built from it. A name that only C++ refuses is a warning, which a project that builds in C can accept. */
export const codeName = rule({
  id: 'code-name', says: 'Every name can be used in code',
  check: ({ p }) => ({ findings: [...enumClashes(p).map((x) => finding('code-name', `enum-clash/${x.about}`, {
    item: `${x.type} on ${x.bus}`, level: 'Error', text: `${x.text} The headers leave out what would get the wrong values.`, evidence: x.text, where: 'messages', devices: [], targets: [
      ...x.signals.map((s): FindingTarget => ({ label: `${s.name}, ${s.id}`, action: 'Open', screen: 'signals', param: s.id })),
      ...x.places.map((at) => toFrame(p, at.realization, at.frame, at.field.tag, at.field.signalId)),
    ],
  })), ...codeNameFaults(p).map((x) => finding('code-name', x.about, x.bus ? {
    item: x.name, level: x.cppOnly ? 'Warning' : 'Error', text: x.text, evidence: x.name, where: screenOf(x.bus.protocol), devices: [], targets: [{ label: x.name, action: 'Open', screen: screenOf(x.bus.protocol), param: x.name }],
  } : {
    item: x.message?.name ?? x.signal?.name ?? realizationText(p, x.places[0].realization), level: x.cppOnly ? 'Warning' : 'Error',
    text: `${x.text} The ${x.cppOnly ? 'C++ header leaves' : 'headers leave'} out ${x.places.every((at) => at.channel) ? 'every analog channel' : x.places.some((at) => at.channel) ? 'every frame and analog channel' : 'every frame'} that uses it.`, evidence: x.name, where: x.inRecord ? (x.signal ? 'signals' : 'messages') : x.places[0].channel ? 'analog' : 'messages', devices: [],
    targets: [
      ...(x.message ? [{ label: x.message.name, action: 'Open' as const, screen: 'messages' as const, param: x.message.id }] : []),
      ...(x.signal ? [{ label: x.signal.name, action: 'Open' as const, screen: 'signals' as const, param: x.signal.id }] : []),
      ...(x.inRecord ? [] : x.places).flatMap((at): FindingTarget[] => (at.frame ? [toFrame(p, at.realization, at.frame, at.field?.tag, at.field?.signalId)]
        : at.channel ? [{ label: `${signalById(p, at.channel.signalId)?.name ?? at.channel.id} on ${at.realization.bus}`, action: 'Open', screen: 'analog', param: at.realization.bus, target: { realization: at.realization.id, channel: at.channel.id } }] : [])),
    ],
  }))] }),
});

/** Flagged once a device has started mapping. These are the variables of Flight software, by its name. */
export const unmapped = rule({
  id: 'unmapped',
  check: ({ p }) => {
    const flightSoftware = allTargets(p).find((t) => t.id === BUILT_IN_TARGETS[0].id)!.name;
    return { findings: p.devices.flatMap((d): Finding[] => {
      const all = pathCover(p, d.id);
      const c = counted(all);
      return c.mapped > 0 && c.mapped < c.total ? [finding('unmapped', d.id, {
        // "Signals" while each has one path, as it has always said.
        item: d.id, level: 'Warning', text: `${c.total - c.mapped} of ${c.total} ${countsPaths(p, d.id, c.total) ? 'paths' : 'signals'} ${c.total - c.mapped === 1 ? 'is' : 'are'} not mapped to ${flightSoftware}.`, where: 'software', devices: [d.id],
        evidence: all.filter((x) => !x.mapping).map((x) => x.signalId).sort().join(', '),
        targets: [{ label: d.id, action: 'Open', screen: 'software', param: d.id, target: { show: 'fill' } }],
      })] : [];
    }) };
  },
});

/** The names of each LRU that are on no path and none that is gone: they are assigned by hand. Those set aside are not these. */
function namesNotAssigned(p: Project): { device: string; names: string[] }[] {
  const out = new Map<string, string[]>();
  // In stored form, with IDs for names, paths cannot be listed.
  if (p.devices.some((d) => d.name !== undefined)) return [];
  const add = (of: string, signalId: string, name: string) => {
    // A signal that the LRU no longer handles is listed as that, not here.
    const d = deviceById(p, of);
    if (!d || !messagesAt(p, d.id).some((m) => m.signalIds.includes(signalId))) return;
    const own = out.get(d.id) ?? out.set(d.id, []).get(d.id)!;
    own.push(`${signalId} ${name}`);
  };
  for (const { record: m, place } of placeRecords(p, signalVariables(p)).off) {
    if (place.at === 'gone') continue;
    for (const name of [m.variable, m.simulation]) if (name?.trim()) add(m.device, m.signalId, name.trim());
  }
  const used = new Set(bindingsInUse(p));
  for (const { record: b, place } of placeRecords(p, signalBindingsOf(p)).off) {
    if (place.at !== 'gone' && used.has(b)) add(b.device, b.signalId, b.path);
  }
  return [...out].map(([device, names]) => ({ device, names }));
}


export const namesUnassigned = rule({
  id: 'names-not-assigned',
  check: ({ p }) => ({ findings: namesNotAssigned(p).map(({ device, names }) => finding('names-not-assigned', device, {
    item: device, level: 'Warning', text: `${plural(names.length, 'name')} ${names.length === 1 ? 'is' : 'are'} not assigned to a path.`, where: 'software', devices: [device],
    evidence: names.sort().join(', '),
    targets: [{ label: device, action: 'Open', screen: 'software', param: device }],
  })) }),
});

/** What only the header generator finds. A frame that is not complete, or a name or ID that is wrong, has a finding of its own. */
const OF_FRAME = /is already declared by|^Two fields are named|neither a basic type nor an enumeration/;
const OF_ENUM = /has two values with the same name|does not fit the enumeration's type/;

/**
 * What keeps a frame out of a generated header and no other rule says, such as a name that is declared twice. An error
 * where the C header cannot have it, a warning where only C++ cannot. One for each frame, and one for an enumeration
 * however many frames use it. And, to know, where two messages of one definition are told apart by the name in code. `said` are
 * the frames of which another finding says that their ID is not the expected one.
 */
function headerFaults(p: Project, said: ReadonlySet<string>): Finding[] {
  const out = new Map<string, { item: string; why: string; inC: boolean; left: Set<string>; buses: Set<string> }>();
  const pairs = new Map<string, Finding>();
  const apart: Finding[] = [];
  const toCode = (bus: string): FindingTarget => ({ label: bus, action: 'Open in Code', screen: 'code', param: bus });
  for (const bus of codegenBuses(p)) {
    for (const other of sameInCode(p, bus)) {
      const key = [bus.id, other.id].sort().join('/');
      if (!pairs.has(key)) pairs.set(key, finding('header', `${key}/name`, { item: bus.name, level: 'Error', text: sameInCodeText(bus, other), where: 'code', devices: [], targets: [toCode(bus.name)] }));
    }
    for (const lang of ['c', 'cpp'] as const) for (const d of builtHeader(p, bus.name, lang, 'values').definitions) {
      if (d.state !== 'blocked' || d.example) continue;
      const ofEnum = d.notes.filter((n) => OF_ENUM.test(n));
      // One frame declares several names, and the first says it. Values of one name are declared twice for that reason alone.
      const own = d.notes.find((n) => OF_FRAME.test(n) && !(ofEnum.length && n.endsWith('by this same frame.')));
      for (const [about, item, why] of [...(own ? [[`${bus.id}/${d.frameId}`, `${d.title} on ${bus.name}`, own]] : []), ...ofEnum.map((n) => [`enum/${n}`, n.split(/:| has /)[0], n])]) {
        const known = out.get(about) ?? { item, why, inC: false, left: new Set<string>(), buses: new Set<string>() };
        known.inC ||= lang === 'c';
        known.left.add(`${d.title} on ${bus.name}`);
        known.buses.add(bus.name);
        out.set(about, known);
      }
    }
    const names = frameNames(p, bus.name);
    for (const [id, { name, beside }] of names) if (beside && !said.has(id) && !said.has(beside)) {
      apart.push(finding('header', `${bus.id}/${id}/apart`, { item: `${name} on ${bus.name}`, level: 'Info', text: `Two messages of one definition are on ${bus.name}. In code, ${id} is ${name} and ${beside} is ${names.get(beside)!.name}.`, where: 'code', devices: [], targets: [toCode(bus.name)] }));
    }
  }
  return [...pairs.values(), ...[...out].map(([about, x]) => finding('header', about, {
    item: x.item, level: x.inC ? 'Error' : 'Warning', text: `${x.why} The ${x.inC ? '' : 'C++ '}header leaves out ${list([...x.left])}.`, where: 'code', devices: [], targets: [...x.buses].map(toCode),
  })), ...apart];
}

export const header = rule({
  id: 'header', needs: ['frames', 'instances'],
  check: ({ p, frames, instances }) => {
    // An ID that is not what a receiver expects is one finding, and not another one for the name in code that follows from it.
    const otherId = new Set(instances.flatMap((f) => (!f.unassessed && f.wire?.rows.some((x) => x.field === 'address' && !x.same) ? f.wire.sender.target?.realization ?? [] : [])));
    return { findings: headerFaults(p, new Set(frames.flatMap(({ r, f }) => (otherId.has(r.id) ? [f.id] : [])))) };
  },
});
