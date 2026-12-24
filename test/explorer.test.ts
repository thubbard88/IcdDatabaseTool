import { describe, expect, it } from 'vitest';
import { actionFor } from '../src/extension/explorerActions';
import { countText, indexFindings, recordsOf } from '../src/extension/explorerFindings';
import { EMPTY, RECENT, clearRecent, memoryKey, pin, readMemory, touch, unpin } from '../src/extension/explorerMemory';
import { sidebarTree, type Node } from '../src/extension/sidebarTree';
import { runChecks } from '../src/webview/lib/checks';
import { named } from '../src/storage/names';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

const kids = (n: Node) => n.children?.() ?? [];
const walk = (nodes: Node[]): Node[] => nodes.flatMap((n) => [n, ...walk(kids(n))]);
const find = (nodes: Node[], label: string) => walk(nodes).find((n) => n.label === label)!;
const top = (nodes: Node[], label: string) => nodes.flatMap((n) => (n.id === 'logical' || n.id === 'physical' ? kids(n) : [n])).find((n) => n.label === label)!;

/** The sample, with hardware types for the devices' ports: FCC-A has a spare one, and one of ADC-1's is not in the type. */
function typed(): Project {
  const p = sampleProject();
  return {
    ...p,
    deviceTypes: [
      { id: 'FCC', name: 'FCC', ports: [{ id: 'CAN1', protocol: 'CAN', direction: 'Bidirectional', rates: [500000] }, { id: 'SPARE', protocol: 'ARINC 429', direction: 'Receive' }] },
      { id: 'ADC', name: 'ADC', ports: [{ id: 'CAN1', protocol: 'CAN', direction: 'Transmit' }] },
    ],
    devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, typeId: 'FCC', ports: d.ports.map((x) => (x.name === 'CAN1' ? { ...x, portId: 'CAN1' } : x)) }
      : d.id === 'ADC-1' ? { ...d, typeId: 'ADC', ports: d.ports.map((x) => (x.name === 'CAN1' ? { ...x, portId: 'CAN1' } : x.name === 'A429 TX3' ? { ...x, portId: 'GONE' } : x)) } : d)),
  };
}

describe('ports in the side bar', () => {
  const tree = sidebarTree(typed());
  const device = (name: string) => find(tree, name);

  it('shows direction from the hardware, and what is missing', () => {
    const fcc = kids(top(tree, 'Devices')).find((n) => n.label === 'FCC-A')!;
    const can = kids(fcc).find((n) => n.label === 'CAN1')!;
    expect(can.description).toMatch(/^sends and receives · to CAN-A/);
    expect(can.icon).toBe('arrow-swap');
    const adc = kids(top(tree, 'Devices')).find((n) => n.label === 'ADC-1')!;
    expect(kids(adc).find((n) => n.label === 'CAN1')!.description).toMatch(/^sends · to CAN-A/);
    const gone = kids(adc).find((n) => n.label === 'A429 TX3')!;
    expect(gone.description).toContain('not in its LRU type');
    expect(gone.icon).toBe('warning');
    expect(device('FCC-A')).toBeTruthy();
  });

  it('puts the ports that are wired to nothing together, with the ones the type lists and the installation does not', () => {
    const fcc = kids(top(tree, 'Devices')).find((n) => n.label === 'FCC-A')!;
    const unused = kids(fcc).find((n) => n.label === 'Unconnected ports')!;
    expect(unused.description).toBe('1 port');
    expect(kids(unused).map((n) => [n.label, n.description])).toEqual([['SPARE', 'receives · not wired · capabilities not defined']]);
    // A device with all its ports wired has no such heading.
    expect(kids(kids(top(tree, 'Devices')).find((n) => n.label === 'DCU')!).some((n) => n.label === 'Unconnected ports')).toBe(false);
  });

  it('keeps a bus that travels with no port of the device findable', () => {
    const p = sampleProject();
    const loose = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, ports: d.ports.filter((x) => x.bus !== 'DISC-J4') } : d)) };
    const fcc = kids(top(sidebarTree(loose), 'Devices')).find((n) => n.label === 'FCC-A')!;
    const can = kids(fcc).find((n) => n.label === 'DISC-J4');
    expect(can?.description).toBe('no port');
    expect(kids(can!).length).toBeGreaterThan(0);
  });
});

describe('badges from the checks', () => {
  const p = sampleProject();
  const index = indexFindings(named(p));
  const report = runChecks(named(p));

  it('counts each open error and warning once in the total, however many records it names', () => {
    const levels = report.findings.filter((f) => f.level === 'Error' || f.level === 'Warning');
    expect(index.total.errors + index.total.warnings).toBe(levels.length);
    // A finding about two records is in both of their counts, and in the total once.
    const records = levels.map((f) => recordsOf(named(p), f).length);
    expect(Math.max(...records)).toBeGreaterThan(1);
    const sum = [...index.byRecord.values()].reduce((n, c) => n + c.errors + c.warnings, 0);
    expect(sum).toBeGreaterThan(levels.length);
  });

  it('puts the count in words on the item, its headings and the review entry, and not in colour alone', () => {
    const tree = sidebarTree(p, { findings: index });
    const withCounts = walk(tree).filter((n) => n.counts);
    expect(withCounts.length).toBeGreaterThan(2);
    for (const n of withCounts) expect(n.description).toMatch(/\b(error|errors|warning|warnings)\b/);
    expect(top(tree, 'Devices').description).toContain(countText(index.byKind.get('device')!));
    expect(kids(find(tree, 'Analysis and review')).find((n) => n.label === 'Checks')!.description).toBe(countText(index.total));
  });

  it('lists Health with the places to review, and opens it as a screen, with no address of its own made up', () => {
    const health = kids(find(sidebarTree(p), 'Analysis and review')).find((n) => n.label === 'Health')!;
    expect(health.open).toEqual({ screen: 'health' });
  });

  it('counts the same record the same wherever the tree shows it, and each ID once', () => {
    const tree = sidebarTree(p, { findings: index, pinned: [{ kind: 'device', id: named(p).devices[0].uid ?? named(p).devices[0].id }] });
    const every = walk(tree);
    const ids = every.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    const same = every.filter((n) => n.ref?.kind === 'message' && n.ref.id === 'ICD-MSG-0142' && n.counts);
    expect(new Set(same.map((n) => countText(n.counts!))).size).toBeLessThanOrEqual(1);
  });

  it('leaves a finding that a decision accepts out', () => {
    const warning = report.findings.find((f) => f.level === 'Warning')!;
    const accepted = { ...p, dispositions: [{ finding: warning.id, item: warning.item, text: warning.text, evidence: warning.evidence, reason: 'Checked', reviewer: 'x', date: '2026-01-01' }] };
    const after = indexFindings(named(accepted));
    expect(after.total.warnings).toBe(index.total.warnings - 1);
  });
});

describe('pinned and recent', () => {
  const p = sampleProject();
  const fcc = named(p).devices.find((d) => d.id === 'FCC-A')!;
  const ref = { kind: 'device', id: fcc.uid ?? fcc.id } as const;

  it('lists them by permanent ID, so a rename keeps them and a deleted record drops out', () => {
    const before = sidebarTree(p, { pinned: [ref, { kind: 'bus', id: 'ICD-BUS-0001' }, { kind: 'signal', id: 'ICD-SIG-9999' }] });
    expect(kids(find(before, 'Pinned')).map((n) => n.label)).toEqual(['FCC-A', 'CAN-A']);
    const renamed = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, id: 'FCC-X' } : d)) };
    const after = sidebarTree(renamed, { pinned: [ref] });
    expect(kids(find(after, 'Pinned')).map((n) => n.label)).toEqual(['FCC-X']);
    expect(sidebarTree(p, { pinned: [{ kind: 'signal', id: 'ICD-SIG-9999' }] }).some((n) => n.label === 'Pinned')).toBe(false);
    expect(sidebarTree(p).some((n) => n.label === 'Recent')).toBe(false);
  });

  it('marks what is pinned, expands from the pinned item, and keeps IDs apart from the same item below', () => {
    const tree = sidebarTree(p, { pinned: [ref] });
    const pinned = kids(find(tree, 'Pinned'))[0];
    expect(pinned.pinned).toBe(true);
    expect(pinned.children).toBeTruthy();
    expect(walk(tree).filter((n) => n.label === 'FCC-A').every((n) => n.pinned)).toBe(true);
  });

  it('remembers per project, newest first and no more than the last few', () => {
    let m = EMPTY;
    for (let i = 0; i < RECENT + 3; i++) m = touch(m, { kind: 'signal', id: `S${i}` });
    m = touch(m, { kind: 'signal', id: 'S5' });
    expect(m.recent).toHaveLength(RECENT);
    expect(m.recent[0].id).toBe('S5');
    expect(m.recent.filter((r) => r.id === 'S5')).toHaveLength(1);
    expect(clearRecent(m).recent).toEqual([]);
    expect(unpin(pin(pin(m, ref), ref), ref).pinned).toEqual([]);
    expect(pin(pin(EMPTY, ref), ref).pinned).toEqual([ref]);
  });

  it('reads what is stored as far as it can be read, and keeps projects in different places apart', () => {
    expect(readMemory({ pinned: [ref, { kind: 'nope', id: 'x' }, 7], recent: 'x' })).toEqual({ pinned: [ref], recent: [] });
    expect(readMemory(undefined)).toEqual(EMPTY);
    expect(memoryKey({ kind: 'folder', path: '/a' })).not.toBe(memoryKey({ kind: 'folder', path: '/b' }));
    const db = { kind: 'postgres', host: 'h', port: 5432, database: 'd', user: 'u', project: 'one' } as const;
    expect(memoryKey(db)).not.toBe(memoryKey({ ...db, project: 'two' }));
  });
});

describe('context actions', () => {
  const tree = sidebarTree(sampleProject());
  const node = (label: string) => find(tree, label);

  it('asks for the forms the workbench has, and for no other', () => {
    expect(actionFor('add', top(tree, 'Devices'))).toEqual({ action: 'add', kind: 'device' });
    expect(actionFor('add', node('ADC-1'))).toEqual({ action: 'add', kind: 'device' });
    expect(actionFor('quick', node('ADC-1'))).toEqual({ action: 'quick', kind: 'device' });
    expect(actionFor('quick', node('Screens'))).toBeUndefined();
    expect(actionFor('delete', node('ADC-1'))).toEqual({ action: 'delete', kind: 'device', param: 'ADC-1' });
    expect(actionFor('edit', node('AirData_Status'))).toEqual({ action: 'edit', kind: 'message', param: 'ICD-MSG-0142' });
    expect(actionFor('delete', node('[Mach]'))).toEqual({ action: 'delete', kind: 'signal', param: 'ICD-SIG-0613' });
    expect(actionFor('edit', node('ADC-1'))).toBeUndefined();
    expect(actionFor('delete', node('CAN-A'))).toBeUndefined();
    expect(actionFor('add', node('Screens'))).toBeUndefined();
  });
});
