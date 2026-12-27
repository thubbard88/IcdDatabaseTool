// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { recordProblems } from '../../src/storage/validate';
import { designOfStored, kept } from '../../src/storage/records';
import { commitChanges, pendingChanges } from '../../src/webview/lib/changes';
import { runChecks } from '../../src/webview/lib/checks';
import { mergeProjects } from '../../src/webview/lib/commits';
import { changeId } from '../../src/webview/lib/diff';
import { instanceFindings } from '../../src/webview/lib/instances/findings';
import { install, setValue, transmit, upgrade, wire } from '../../src/webview/lib/instances/installations';
import { editDefinition, editInterface, release, reviseFrom } from '../../src/webview/lib/instances/revisions';
import { subscribe } from '../../src/webview/lib/instances/subscriptions';
import type { Edited, InstanceDesign, NewId } from '../../src/webview/lib/instances/types';
import { definitionRevision, effectiveFrame } from '../../src/webview/lib/instances/values';
import { affectedBy, moveAll } from '../../src/webview/lib/library/affected';
import { aroundOf, importPackage, type Imported } from '../../src/webview/lib/library/import';
import { exportPackage, hashOf, LIMITS, newNamespace, readPackage, type LibraryPackage } from '../../src/webview/lib/library/package';
import { checksum } from '../../src/webview/lib/sha256';
import { setMessage } from '../../src/webview/lib/instances/present';
import { formOf, replaceSignal } from '../../src/webview/lib/editSignal';
import { editRecords } from '../../src/webview/lib/editRecords';
import type { Project } from '../../src/webview/model/types';
import { copy, done, threeAdcs, type Scenario } from './fixtures';
import { projectOf } from './project';

/* Issue #187, with a made-up supplier and a made-up air data computer. */

const library = { namespace: 'example-avionics-482137', supplier: 'Example Avionics' };
const design = (p: Project) => designOfStored(kept(p));
const made = (p: Project, ...edits: ((d: InstanceDesign, newId: NewId) => Edited)[]) => edits.reduce((q, e) => { const { project, result } = editRecords(q, e); expect(result.problems).toEqual([]); return project; }, p);

/** The supplier's project, with 1.2 and a 1.3 that sends twice as often and carries one signal more. */
function supplier(): Scenario & { d3: InstanceDesign; r3: string } {
  const s = threeAdcs();
  const extra = { ...copy(s.d.signals[0]), id: 'ICD-SIG-0999', name: '[Total Pressure]' };
  let d: InstanceDesign = { ...s.d, signals: [...s.d.signals, extra] };
  d = done(reviseFrom(d, s.definition, '1.3', s.newId));
  const definition = d.definitions[0].revisions[1].id;
  d = done(editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; c.signalIds.push(extra.id); return c; }, s.newId));
  d = done(reviseFrom(d, s.interface, '1.3', s.newId));
  const r3 = d.interfaces[0].revisions[1].id;
  d = done(editInterface(d, r3, (c) => ({ ...c, outputs: c.outputs.map((o) => ({ ...o, definition })) }), s.newId));
  for (const id of [definition, r3]) d = done(release(d, id, 'A. Reviewer', '2026-12-24'));
  return { ...s, d3: d, r3 };
}
const packed = (d: InstanceDesign, id: string, from = library, source = 'ICD-500 rev C') => { const x = exportPackage(d, id, from, source); expect(x.problems).toEqual([]); return x; };
const read = (text: string): LibraryPackage => { const x = readPackage(text); expect(x.problems).toEqual([]); return x.pack!; };
/** A project of another company: receivers and buses, and nothing of the supplier. */
const customer = (): Project => {
  const { d } = threeAdcs();
  return projectOf({ ...d, signals: [], deviceTypes: [], definitions: [], interfaces: [], messages: [], subscriptions: [], realizations: [], mappings: [], devices: d.devices.filter((x) => x.name!.startsWith('FCC')) });
};
function taken(p: Project, pack: LibraryPackage): { p: Project; result: Imported } {
  let result!: Imported;
  // As somebody who takes the supplier's figures as what is required, so that the two projects stay alike.
  const { project } = editRecords(p, (d, newId) => (result = importPackage(d, pack, aroundOf(p), newId, { asRequired: true })));
  return { p: project, result };
}
const fits = (p: Project, pack: LibraryPackage) => { const x = taken(p, pack); expect(x.result.rows.filter((r) => !['new', 'same', 'used'].includes(r.state))).toEqual([]); expect(x.result.problems).toEqual([]); return x; };
const states = (r: Imported) => r.rows.map((x) => x.state).reduce<Record<string, number>>((n, s) => ({ ...n, [s]: (n[s] ?? 0) + 1 }), {});
/** Makes a package say something else, and gives it a hash that fits. */
const forged = (pack: LibraryPackage, change: (x: LibraryPackage) => void) => { const next = copy(pack); change(next); next.hash = hashOf(next); return read(JSON.stringify(next)); };

/** Three LRUs with the interface, each on a bus of its own, each read by an FCC. */
function installed(p: Project, revision: string): Project {
  return ['L', 'C', 'R'].reduce((q, channel, i) => made(q,
    (d, n) => install(d, { name: `ADC-${channel}`, title: 'Air data computer', typeId: d.deviceTypes![0].id, interfaceRevision: revision, redundancy: { group: 'ADC', channel }, diagram: { x: 0, y: 0 } }, n),
    (d) => wire(d, d.devices.at(-1)!.id, 'P1', d.buses[i].id),
    (d, n) => transmit(d, d.messages.at(-1)!.id, { bus: d.buses[i].id, port: 'P1' }, n),
    (d) => subscribe(d, { messageId: d.messages.at(-1)!.id, device: d.devices.filter((x) => x.name!.startsWith('FCC'))[i].id })), p);
}
const committed = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { author: 'Ann', message: 'Imported', date: '2026-12-24T10:00:00Z' });

describe('one supplier interface in two projects', () => {
  it('has three LRUs in each, and one moves to 1.3 while the others and the old release stay', () => {
    const s = supplier();
    const [v2, v3] = [read(packed(s.d, s.interface).text), read(packed(s.d3, s.r3).text)];
    for (const start of [customer(), customer()]) {
      const first = fits(start, v2);
      let p = committed(installed(first.p, first.result.revision!));
      p = { ...p, baselines: [{ label: '1.0', state: 'Released', checksum: checksum(p.committed), snapshot: copy(p.committed) }] };
      const baseline = checksum(p.baselines);
      const old = design(p);

      const second = fits(p, v3);
      const now = design(second.p);
      expect(now.interfaces).toHaveLength(1);
      expect(now.interfaces[0].revisions.map((r) => r.label)).toEqual(['1.2', '1.3']);
      for (const k of ['devices', 'messages', 'subscriptions', 'realizations'] as const) expect(now[k]).toEqual(old[k]);
      for (const [a, b] of [[now.definitions, old.definitions], [now.interfaces, old.interfaces]]) expect(a[0].revisions[0]).toEqual(b[0].revisions[0]);

      const [left, center, right] = now.devices.filter((x) => x.name!.startsWith('ADC'));
      const after = made(second.p, (d, n) => upgrade(d, [center.id], second.result.revision!, n));
      const d = design(after);
      const sent = (device: string) => { const r = d.realizations.find((x) => d.messages.find((m) => m.id === x.messageId)!.publisher === device)!; return effectiveFrame(d, r, r.frames[0])!.rateHz; };
      expect([left, center, right].map((x) => sent(x.id))).toEqual([50, 100, 50]);
      for (const x of [left, right]) expect(d.devices.find((y) => y.id === x.id)).toEqual(x);
      expect(checksum(after.baselines)).toBe(baseline);
    }
  });

  it('adds nothing twice when a package is imported again, and names every record as the file does where the number is free', () => {
    const s = supplier();
    const pack = read(packed(s.d3, s.r3).text);
    const { p, result } = fits(customer(), pack);
    expect(states(result)).toEqual({ new: result.rows.length });
    expect(result.rows.every((r) => r.is === r.id.split('/')[1])).toBe(true);
    const again = fits(p, pack);
    expect(states(again.result)).toEqual({ same: result.rows.length });
    expect(design(again.p)).toEqual(design(p));
    expect(recordProblems(design(p))).toEqual([]);
    expect(instanceFindings(design(p)).filter((f) => f.level === 'Error')).toEqual([]);
  });

  it('gives another number where the project has a record of that number that it never gave out itself', () => {
    const s = supplier();
    const p = customer();
    const own = { ...design(p), signals: [{ ...s.d.signals[0], id: 'ICD-SIG-0002', name: '[Mine]' }], definitions: [{ id: s.d.definitions[0].id, revisions: [{ ...copy(s.d.definitions[0].revisions[0]), name: 'Mine', signalIds: [], encodings: [] }] }] };
    let n = 700_000;
    const { design: d, problems } = importPackage(own, read(packed(s.d, s.interface).text), { ...aroundOf(p), used: new Set() }, (kind, within) => `${within ? `${within}-R` : `ICD-${kind}-`}${++n}`);
    expect(problems).toEqual([]);
    expect(new Set(d.definitions.map((x) => x.id)).size).toBe(2);
  });

  it('keeps apart two suppliers that use the same numbers', () => {
    const s = supplier();
    const other = forged(read(packed(s.d, s.interface, { namespace: 'other-100001', supplier: 'Other' }).text), (x) => { for (const y of x.content.signals) y.name = y.name.replace('[', '[Other '); });
    const one = fits(customer(), read(packed(s.d, s.interface).text));
    const two = fits(one.p, other);
    expect(states(two.result).same).toBeUndefined();
    expect(design(two.p).interfaces.map((x) => x.revisions[0].origin!.supplier)).toEqual(['Example Avionics', 'Other']);
    expect(design(two.p).interfaces[1].id).toMatch(/^ICD-IFC-\d{6}$/);
    expect(recordProblems(design(two.p))).toEqual([]);
    // And the next version of each finds its own.
    expect(states(fits(two.p, read(packed(s.d3, s.r3).text)).result)).toMatchObject({ new: 3 });
  });
});

describe('what a package states of rates and resolutions', () => {
  const s = supplier();
  const pack = read(packed(s.d, s.interface).text);
  const without = (p: Project) => { let result!: Imported; const { project } = editRecords(p, (d, newId) => (result = importPackage(d, pack, aroundOf(p), newId))); return { p: project, result }; };
  const stated = pack.content.signals.filter((x) => x.rateHz !== undefined);

  it('is not taken as required unless somebody says so, and the frames and where they are from are kept', () => {
    expect(stated.length).toBeGreaterThan(0);
    const { p, result } = without(customer());
    expect(result.problems).toEqual([]);
    expect(design(p).signals.filter((x) => x.rateHz !== undefined || x.resolution !== undefined)).toEqual([]);
    expect(result.rows.find((r) => r.kind === 'Signal' && r.id === stated[0].id)!.text).toContain('Not taken as required by the aircraft.');
    const revision = design(p).definitions[0].revisions[0];
    expect(revision.origin).toMatchObject({ supplier: 'Example Avionics', source: 'ICD-500 rev C', hash: pack.hash });
    expect(revision.encodings[0].frames[0].rateHz).toBe(pack.content.definitions[0].revisions[0].encodings[0].frames[0].rateHz);
    expect(states(without(p).result)).toEqual({ same: result.rows.length });
  });

  it('is counted by signal, and is an accuracy or an end-to-end limit too', () => {
    const more = forged(pack, (x) => { Object.assign(x.content.signals[0], { accuracy: 2, endToEndMs: 80, resolution: '0.125' }); });
    const take = (asRequired: boolean) => { let r!: Imported; const { project } = editRecords(customer(), (d, newId) => (r = importPackage(d, more, aroundOf(customer()), newId, { asRequired }))); return { r, s: design(project).signals[0] }; };
    const no = take(false);
    expect([no.s.rateHz, no.s.resolution, no.s.accuracy, no.s.endToEndMs]).toEqual([undefined, undefined, undefined, undefined]);
    expect(no.r.rows.filter((r) => r.untaken === 'new')).toHaveLength(more.content.signals.filter((x) => [x.rateHz, x.resolution, x.accuracy, x.endToEndMs].some((v) => v !== undefined)).length);
    expect(no.r.rows.find((r) => r.id === more.content.signals[0].id)!.text).toMatch(/a resolution of 0\.125.*an accuracy of ±2.*an end-to-end limit of 80 ms/);
    const yes = take(true);
    expect(yes.s).toMatchObject({ accuracy: 2, endToEndMs: 80, resolution: '0.125' });
    expect(yes.r.rows.filter((r) => r.untaken)).toEqual([]);
  });

  it('neither stops an import nor changes the requirement of a signal that the project has by that name', () => {
    const own = { ...copy(s.d.signals[0]), id: 'ICD-SIG-0001', rateHz: 25, resolution: '0.25' };
    const faster = forged(pack, (x) => { Object.assign(x.content.signals.find((y) => y.name === own.name)!, { rateHz: 50, resolution: '0.125' }); });
    for (const asRequired of [false, true]) {
      let r!: Imported;
      const start = projectOf({ ...design(customer()), signals: [own] });
      const { project } = editRecords(start, (d, newId) => (r = importPackage(d, faster, aroundOf(start), newId, { asRequired })));
      expect(r.problems).toEqual([]);
      expect(design(project).signals.find((x) => x.id === own.id)).toMatchObject({ rateHz: 25, resolution: '0.25' });
      const row = r.rows.find((x) => x.is === own.id)!;
      expect([row.state, row.untaken]).toEqual(['used', 'kept']);
      expect(row.text).toMatch(/states a rate of 50 Hz and a resolution of 0\.125 kt for it.*keeps what it requires: a rate of 25 Hz and a resolution of 0\.25/);
    }
  });

  it('never takes the place of what the project requires', () => {
    const { p } = without(customer());
    const asked = made(p, (d) => ({ design: { ...d, signals: d.signals.map((x) => ({ ...x, rateHz: 1 })) }, problems: [], notes: [] }));
    const again = without(asked);
    expect(again.result.problems).toEqual([]);
    expect(design(again.p).signals.map((x) => x.rateHz)).toEqual(design(asked).signals.map(() => 1));
    expect(again.result.rows.find((r) => r.id === stated[0].id)!.text).toContain('The project keeps what it requires: a rate of 1 Hz');
  });
});

describe('export and import again', () => {
  it('gives the same file, also from a project that had to give other numbers', () => {
    const s = supplier();
    const { text, pack } = packed(s.d3, s.r3);
    expect(packed(copy(s.d3), s.r3).text).toBe(text);
    const crowded = projectOf({ ...design(customer()), signals: [{ id: 'ICD-SIG-0611', name: '[Mine]', type: 'float' }] });
    for (const start of [customer(), crowded]) {
      const { p, result } = fits(start, pack!);
      expect(packed(design(p), result.revision!, { namespace: 'customer-300003', supplier: 'Customer' }, 'ignored').text).toBe(text);
    }
    expect(states(fits({ ...projectOf(s.d3), library }, pack!).result)).toEqual({ same: pack!.dependencies.length + 1 });
  });

  it('goes on calling a signal by its own ID after a supplier was found to mean the same one', () => {
    const s = supplier();
    const mine = { ...projectOf(s.d), library: { namespace: 'mine-300003', supplier: 'Mine' } };
    const before = packed(design(mine), s.interface, mine.library).text;
    const { p, result } = fits(mine, read(packed(s.d3, s.r3).text));
    expect(result.rows.filter((r) => r.state === 'used').length).toBeGreaterThan(5);
    expect(packed(design(p), s.interface, mine.library).text).toBe(before);
  });

  it('puts a revision after the one it was made from, whatever their numbers', () => {
    const s = supplier();
    const d = JSON.parse(JSON.stringify(s.d3).replaceAll(s.interface, 'ICD-IFC-5005-R9').replaceAll(s.r3, 'ICD-IFC-5005-R10')) as InstanceDesign;
    expect(packed(d, 'ICD-IFC-5005-R10').pack!.content.interfaces[0].revisions.map((r) => r.label)).toEqual(['1.2', '1.3']);
  });

  it('names no people, and requirements only when asked', () => {
    const s = supplier();
    const cite = (p: string) => [{ id: `${p}-1`, title: 'Air data', url: 'https://requirements.example/1' }];
    const own = copy(s.d3);
    own.signals[0] = { ...own.signals[0], owner: 'B. Owner', requirements: cite('SIG') };
    for (const r of own.definitions[0].revisions) r.requirements = cite('MSG');
    const [bare, full] = [false, true].map((x) => exportPackage(own, s.r3, library, '', x));
    for (const x of [bare, full]) expect(x.text).not.toMatch(/Reviewer|Owner|"by"/);
    expect(bare.text).not.toMatch(/requirements|SIG-1|MSG-1/);
    expect(full.text).toMatch(/"MSG-1"[^]*requirements\.example[^]*"SIG-1"/);
    expect(exportPackage(own, s.r3, library, '', true).text).toBe(full.text);
    // Without any to name, the choice makes no difference.
    const none = copy(s.d3);
    for (const r of none.definitions[0].revisions) r.requirements = [];
    expect(exportPackage(none, s.r3, library, '', true).text).toBe(exportPackage(none, s.r3, library).text);

    for (const [first, second, says] of [[bare, full, true], [full, bare, false]] as const) {
      const { p, result } = fits(customer(), read(first.text));
      const revision = design(p).definitions[0].revisions[0];
      expect(revision.released).toMatchObject({ by: 'Example Avionics', date: '2026-12-24' });
      expect(exportPackage(design(p), result.revision!, library, '', true).text).toBe(first.text);
      expect(exportPackage(design(p), result.revision!, library).text).toBe(bare.text);
      const again = fits(p, read(second.text));
      expect(states(again.result)).toEqual({ same: result.rows.length });
      expect(design(again.p)).toEqual(design(p));
      expect(again.result.rows.some((r) => /without the requirements/.test(r.text ?? ''))).toBe(says);
    }
    const other = forged(read(full.text), (x) => { x.content.definitions[0].revisions[0].requirements![0].id = 'MSG-2'; });
    expect(taken(fits(customer(), read(full.text)).p, other).result.rows.filter((r) => r.state === 'conflict').map((r) => r.text)).toEqual([expect.stringMatching(/differs in "Linked system requirements"/)]);
  });

  it('refuses a working revision', () => {
    const s = threeAdcs({ released: false });
    expect(exportPackage(s.d, s.interface, library).problems[0]).toMatch(/Only a released revision can be exported/);
    expect(newNamespace(' Example Avionics, Inc. ', () => 5)).toBe('example-avionics-inc-100005');
  });
});

describe('what stops an import', () => {
  const s = supplier();
  const pack = read(packed(s.d, s.interface).text);
  const refused = (p: Project, x: LibraryPackage) => {
    const { p: after, result } = taken(p, x);
    expect(after).toBe(p);
    expect(result.problems.length).toBeGreaterThan(0);
    return result.rows.filter((r) => ['conflict', 'missing', 'incompatible'].includes(r.state)).map((r) => `${r.state}: ${r.name}: ${r.text}`).join('\n');
  };

  it('is a released revision with other content, at the interface and at a message', () => {
    const { p } = fits(customer(), pack);
    expect(refused(p, forged(pack, (x) => { x.content.interfaces[0].revisions[0].outputs[0].required = false; }))).toMatch(/conflict: ADC-500 air data 1.2: .*differs in "Outputs"/);
    expect(refused(p, forged(pack, (x) => { x.content.definitions[0].revisions[0].encodings[0].frames[0].rateHz = 10; }))).toMatch(/conflict: AirData_Status 1.2: .*differs in "Encodings"/);
  });
  it('is a signal with another specification, known or only of that name', () => {
    const other = forged(pack, (x) => { x.content.signals[0].unit = 'furlong'; });
    expect(refused(fits(customer(), pack).p, other)).toMatch(/conflict: .*another "Unit"/);
    const named = projectOf({ ...design(customer()), signals: [{ ...copy(s.d.signals[0]), id: 'ICD-SIG-0001', unit: 'furlong' }] });
    expect(refused(named, pack)).toMatch(/^conflict: .*another signal of that name, which differs in "Unit"\..*$/);
  });
  it('is hardware or a bus type that differs, while more ports do not matter', () => {
    const { p } = fits(customer(), pack);
    expect(refused(p, forged(pack, (x) => { x.content.deviceTypes[0].ports[0].direction = 'Receive'; }))).toMatch(/conflict: ADC-500: .*port CAN1 differs in "Direction"/);
    const more = made(p, (d) => ({ design: { ...d, deviceTypes: d.deviceTypes!.map((t) => ({ ...t, ports: [...t.ports, { id: 'X', protocol: 'CAN' }] })) }, problems: [], notes: [] }));
    fits(more, pack);
    const bus = { name: 'House bus', base: 'shared', settings: [], color: '#fff', fill: '#000' };
    const own = forged(pack, (x) => { x.content.busTypes = [bus]; x.content.deviceTypes[0].ports.push({ id: 'H1', protocol: 'House bus' }); });
    expect(design(fits(customer(), own).p).busTypes).toEqual([bus]);
    expect(refused(projectOf({ ...design(customer()), busTypes: [{ ...bus, base: 'point-to-point' }] }), own)).toMatch(/conflict: House bus: .*differs in "Start from"/);
  });
  it('is a record that is needed and not in the file, by name', () => {
    expect(refused(customer(), forged(pack, (x) => { x.content.signals.shift(); }))).toMatch(/^missing: \[.*\]: It is needed/);
    expect(refused(customer(), forged(pack, (x) => { x.content.definitions = []; }))).toMatch(/missing: AirData_Status 1.2/);
    expect(refused(customer(), forged(pack, (x) => { x.content.deviceTypes = []; }))).toMatch(/missing: ADC-500/);
    expect(refused(customer(), forged(pack, (x) => { x.content.deviceTypes[0].ports[0].protocol = 'TTP'; }))).toMatch(/missing: TTP/);
    // Listed by the supplier, though nothing in the file names it.
    expect(refused(customer(), forged(pack, (x) => { x.dependencies.push({ id: `${library.namespace}/ICD-SIG-0997`, name: '[Side Slip]' }); }))).toMatch(/^missing: \[Side Slip\]/);
  });
  it('is a file whose parts do not fit together', () => {
    const wrong: ((x: LibraryPackage) => void)[] = [
      (x) => { x.content.interfaces[0].revisions[0].outputs[0].encodings = [`${x.content.definitions[0].id}-E77`]; },
      (x) => { x.content.interfaces[0].revisions[0].outputs[0].ports = ['CAN9']; },
      (x) => { x.content.interfaces[0].revisions[0].outputs[0].id = 'x/ICD-IFC-1-O1'; },
      (x) => { x.content.signals.push(copy(x.content.signals[0])); },
      (x) => { x.content.signals[0].replaces = x.content.definitions[0].revisions[0].id; },
      (x) => { const [a, b] = x.content.signals; [a.replaces, b.replaces] = [b.id, a.id]; },
    ];
    for (const change of wrong) expect(refused(customer(), forged(pack, change))).toMatch(/incompatible/);
    const later = forged(read(packed(s.d3, s.r3).text), (x) => { x.content.interfaces[0].revisions.reverse(); });
    expect(refused(customer(), later)).toMatch(/incompatible: .*comes after it/);
  });
  it('is a part with the number of another part that the project added to a revision of its own', () => {
    const { p, result } = fits(customer(), pack);
    const own = made(p, (d, n) => reviseFrom(d, result.revision!, '1.3', n), (d, n) => editInterface(d, d.interfaces[0].revisions[1].id, (c) => ({ ...c, inputs: [{ id: '', name: 'Mine', accepts: [c.outputs[0].definition], required: false, ports: ['CAN1'] }] }), n));
    expect(design(own).interfaces[0].revisions[1].origin).toBeUndefined();
    // Without such a part both have a revision 1.3, and the supplier's is told apart.
    const next = fits(own, read(packed(s.d3, s.r3).text));
    expect(design(next.p).interfaces[0].revisions.map((r) => r.label)).toEqual(['1.2', '1.3', '1.3 Example Avionics']);
    expect(packed(design(next.p), next.result.revision!).text).toBe(packed(s.d3, s.r3).text);
    const mine = design(own).interfaces[0].revisions[1].inputs[0].id;
    const clash = forged(read(packed(s.d3, s.r3).text), (x) => { const r = x.content.interfaces[0].revisions[1]; r.inputs = [{ id: `${x.content.interfaces[0].id}${mine.slice(mine.lastIndexOf('-'))}`, name: 'Theirs', accepts: [r.outputs[0].definition], required: false, ports: ['CAN1'] }]; });
    expect(refused(own, clash)).toMatch(/conflict: .*parts of its own revision 1.3/);
  });
});

describe('a signal that the supplier replaced', () => {
  it('stands beside the old one, without a finding about their name, and the old one is not retired', () => {
    const s = supplier();
    const old = s.d3.signals.find((x) => definitionRevision(s.d3, s.definition)!.signalIds.includes(x.id))!;
    const next = forged(read(packed(s.d3, s.r3).text), (x) => {
      const was = `${library.namespace}/${old.id}`;
      const fresh = { ...x.content.signals.find((y) => y.id === was)!, id: `${library.namespace}/ICD-SIG-0998`, unit: 'furlong', replaces: was };
      x.content.signals.push(fresh);
      const r = x.content.definitions[0].revisions[1];
      x.content.definitions[0].revisions[1] = JSON.parse(JSON.stringify(r).replaceAll(was, fresh.id));
    });
    const { p } = fits(fits(customer(), read(packed(s.d, s.interface).text)).p, next);
    const twins = p.signals.filter((x) => x.name === old.name);
    expect(twins.map((x) => [x.id, x.replaces, x.retiredBy])).toEqual([[old.id, undefined, undefined], ['ICD-SIG-0998', old.id, undefined]]);
    // A signal with the old values is not taken for the new one, whether both were here or came in the same file.
    const other = forged(read(packed(s.d, s.interface, { namespace: 'other-100001', supplier: 'Other' }).text), () => {});
    const conflicts = (q: Project, x: LibraryPackage) => taken(q, x).result.rows.filter((r) => r.state === 'conflict').map((r) => r.is);
    expect(conflicts(p, other)).toEqual(['ICD-SIG-0998']);
    expect(conflicts(customer(), forged(next, (x) => { x.content.signals.push({ ...x.content.signals.find((y) => y.id.endsWith(old.id))!, id: `${library.namespace}/ICD-SIG-0999999` }); }))).toEqual(['ICD-SIG-0998']);
    const named = (q: Project) => runChecks(q).findings.filter((f) => f.rule === 'unique-signal');
    expect(named(p)).toEqual([]);
    expect(named({ ...p, signals: p.signals.map(({ replaces: _r, ...x }) => x) })).toHaveLength(1);
  });
});

describe('a file from outside', () => {
  const s = supplier();
  const { text, pack } = packed(s.d, s.interface);
  const why = (x: unknown) => { const r = readPackage(typeof x === 'string' ? x : JSON.stringify(x)); expect(r.pack).toBeUndefined(); return r.problems.join(' '); };
  const deep = (n: number) => '['.repeat(n) + ']'.repeat(n);
  it.each<[string, unknown, RegExp]>([
    ['no JSON', text.slice(0, 500), /not a JSON file/],
    ['null', 'null', /not a library package/],
    ['another kind of file', { kind: 'x' }, /not a library package/],
    ['a newer format', { ...pack, format: 2 }, /newer version.*Update/],
    ['a changed value', { ...pack, package: { ...pack!.package, version: '9' } }, /does not fit its hash/],
    ['a prototype key', text.replace('"kind"', '"__proto__": {}, "kind"'), /field called __proto__/],
    ['deep nesting', `{"kind":${deep(200_000)}}`, /nested more than/],
    ['a long list', { kind: 'x', a: Array(LIMITS.list + 1).fill(0) }, /list of more than/],
    ['a long text', { kind: 'x'.repeat(LIMITS.text + 1) }, /text of more than/],
    ['a value of another type', { ...pack, content: { ...pack!.content, signals: [{ id: 5 }] } }, /content\.signals\[0\]\.id: expected/],
    ['a field nobody knows', { ...pack, content: { ...pack!.content, signals: [{ ...pack!.content.signals[0], secret: 1 }] } }, /signals\[0\]\.secret: expected nothing/],
  ])('is refused with a reason: %s', (_name, x, reason) => { expect(why(x)).toMatch(reason); });
  it('is refused when it is too large, and cannot choose the name of a file', () => {
    expect(why(' '.repeat(LIMITS.bytes + 1))).toMatch(/larger than 10 MB/);
    const odd = readPackage(text.replaceAll('/ICD-IFC-5005', '/../../ICD-IFC-5005'));
    expect(odd.problems.join()).toMatch(/hash/);
    const { result } = fits(customer(), forged(pack!, (x) => { x.content.signals.forEach((y) => { y.id = y.id.replace('/ICD-SIG-', '/../'); }); x.content.definitions = JSON.parse(JSON.stringify(x.content.definitions).replaceAll('/ICD-SIG-', '/../')); x.dependencies = []; }));
    expect(result.rows.filter((r) => r.kind === 'Signal').every((r) => /^ICD-SIG-\d{6}$/.test(r.is!))).toBe(true);
  });
});

describe('what a newer version would change', () => {
  it('names routes, delays, variables, headers and requirements, and moves nobody', () => {
    const s = supplier();
    const first = fits(customer(), read(packed(s.d, s.interface).text));
    let p = installed(first.p, first.result.revision!);
    const cas = design(p).signals[0].id;
    p = made(p, (d) => ({ design: { ...d, mappings: [{ device: d.devices.find((x) => x.name === 'FCC-1')!.id, signalId: cas, variable: 'air_cas', type: 'float', requirement: 'SW-1' }] }, problems: [], notes: [] }));
    const { p: q, result } = fits(p, read(packed(s.d3, s.r3).text));
    const { devices, design: after } = moveAll(design(q), result.revision!);
    const a = affectedBy(design(q), after!);
    expect(devices).toHaveLength(3);
    expect(a.routes).toEqual(['ADC-L.AirData_Status to FCC-1 on CAN-A', 'ADC-C.AirData_Status to FCC-2 on CAN-B', 'ADC-R.AirData_Status to FCC-3 on CAN-C']);
    expect(a.loads).toEqual(['CAN-A', 'CAN-B', 'CAN-C'].map((b) => expect.stringMatching(new RegExp(`^${b}: .* becomes `))));
    expect(a.delays.map((x) => [x.signal, x.before, x.receiver])).toEqual(['FCC-1', 'FCC-2', 'FCC-3'].map((r) => ['[Total Pressure]', 'Not delivered', r]));
    expect(a.mappings).toContainEqual(expect.stringMatching(/^FCC-1, ADC-L\.AirData_Status: air_cas for .* stays/));
    expect(a.mappings).toContainEqual('FCC-1, ADC-L.AirData_Status: [Total Pressure] is new and has no variable.');
    expect(a.headers).toHaveLength(3);
    expect(a.requirements.added.length).toBeGreaterThan(0);
    expect(a.requirements.changed.length).toBeGreaterThan(0);
  });
  it('has nothing to say while no LRU has the interface', () => {
    const s = supplier();
    const { p, result } = fits(customer(), read(packed(s.d, s.interface).text));
    expect(moveAll(design(p), result.revision!)).toEqual({ devices: [], problems: [] });
  });
});

describe('two people who import the same package', () => {
  it('have one record of each after their work is combined', () => {
    const s = supplier();
    const pack = read(packed(s.d, s.interface).text);
    const base = customer();
    const [ann, ben] = [fits(base, pack).p, fits(base, pack).p];
    const { merged, conflicts } = mergeProjects(base, ann, ben);
    expect(conflicts).toEqual([]);
    expect(design(merged)).toEqual(design(ann));
  });
  it('take a file with almost as many signals as the size allows, each replacing the one before, in a few seconds', () => {
    const s = supplier();
    const many = forged(read(packed(s.d, s.interface).text), (x) => {
      const { description: _d, ...one } = x.content.signals[0];
      const base = x.content.signals.length;
      for (let i = base; i < 15_000; i++) x.content.signals.push({ ...one, id: `${library.namespace}/ICD-SIG-${200_000 + i}`, name: `[Extra ${i}]`, ...(i > base ? { replaces: `${library.namespace}/ICD-SIG-${200_000 + i - 1}` } : {}) });
    });
    many.content.signals.reverse();
    const start = performance.now();
    const { signals } = fits(customer(), many).p;
    expect(signals).toHaveLength(15_000);
    expect(signals.filter((x) => x.replaces)).toHaveLength(many.content.signals.filter((x) => x.replaces).length);
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 30_000);
  it('are told when the records got different numbers', () => {
    const s = supplier();
    const d = design(fits(customer(), read(packed(s.d, s.interface).text)).p);
    const twice = copy(d);
    twice.interfaces.push(JSON.parse(JSON.stringify(d.interfaces[0]).replaceAll(d.interfaces[0].id, 'ICD-IFC-700001').replace(/"id":"([^"]*)\/ICD-IFC-700001/, '"id":"$1/' + d.interfaces[0].id)));
    twice.signals.push({ ...copy(d.signals[0]), id: 'ICD-SIG-700001' });
    expect(recordProblems(twice).map((x) => x.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^More than one signal is /), expect.stringMatching(/^More than one description revision is /)]));
    expect(runChecks(projectOf(twice)).findings.filter((f) => /of a supplier library/.test(f.text)).map((f) => f.level)).toEqual(['Error', 'Error']);
  });
});

it('keeps what an LRU set for itself through an import and the move', () => {
  const s = supplier();
  const first = fits(customer(), read(packed(s.d, s.interface).text));
  let p = installed(first.p, first.result.revision!);
  const frame = design(p).realizations[0].frames[0].id;
  p = made(p, (d) => setValue(d, frame, 'address', { address: '0x19F' }));
  const { p: q, result } = fits(p, read(packed(s.d3, s.r3).text));
  const d = design(made(q, (x, n) => upgrade(x, [x.devices.find((y) => y.name === 'ADC-L')!.id], result.revision!, n)));
  expect(d.realizations[0].frames[0].address).toBe('0x19F');
});

it('goes on knowing where a definition is from when its message is edited, and forgets it for a signal made in its place', () => {
  const s = supplier();
  const first = fits(customer(), read(packed(s.d, s.interface).text));
  const p = committed(installed(first.p, first.result.revision!));
  const origin = design(p).definitions[0].revisions[0].origin;
  expect(origin).toBeDefined();
  expect(setMessage(design(p), 0, p.messages[0]).definitions![0].revisions[0].origin).toEqual(origin);
  const old = p.signals.find((x) => x.libraryIds)!;
  const q = replaceSignal(p, old.id, { ...formOf(old), latencyMs: '7' });
  expect(q.signals.find((x) => x.replaces === old.id)).toBeDefined();
  expect(q.signals.find((x) => x.replaces === old.id)!.libraryIds).toBeUndefined();
});
