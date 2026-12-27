import { describe, expect, it } from 'vitest';
import { actionFor } from '../src/extension/explorerActions';
import { recordsOf as recordsIn } from '../src/extension/explorerFindings';
import { EMPTY, pin, readMemory } from '../src/extension/explorerMemory';
import { objectIndex, type Entry } from '../src/core/objectIndex';
import { sidebarTree, type Node } from '../src/extension/sidebarTree';
import type { Finding } from '../src/core/checks';
import type { ScreenId } from '../src/core/places';
import { toInstances } from '../src/core/instances/form';
import { href, parseHash } from '../src/webview/lib/router';
import { nameOf, placeText } from '../src/webview/lib/selection';
import { addressOf, missingParts } from '../src/core/targets';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { sampleDesign } from './instances/fixtures';
import { largeProject } from './largeProject';

const kids = (n: Node | undefined) => n?.children?.() ?? [];
const walk = (nodes: Node[]): Node[] => nodes.flatMap((n) => [n, ...walk(kids(n))]);
const heading = (nodes: Node[], id: string) => nodes.flatMap((n) => (n.group ? kids(n) : [n])).find((n) => n.id === id);
const lines = (nodes: Node[]) => nodes.map((n) => [n.label, n.description]);

const p = redundantExample();
const tree = sidebarTree(p);

describe('interfaces and definitions in the side bar', () => {
  it('are listed with their revisions, and under each who uses it', () => {
    const [definition] = kids(heading(tree, 'definitions'));
    expect([definition.label, definition.description, definition.open]).toEqual(['AirData_Status', 'ICD-DEF-0001', { screen: 'messages', target: { definition: 'ICD-DEF-0001' } }]);
    expect(lines(kids(definition))).toEqual([['1.2', 'released · 3 instances']]);
    expect(lines(kids(kids(definition)[0]))).toEqual([['AirData_Status', 'ADC-L · ICD-MSG-0201'], ['AirData_Status', 'ADC-C · ICD-MSG-0202'], ['AirData_Status', 'ADC-R · ICD-MSG-0203']]);
    const [adc, fcc] = kids(heading(tree, 'interfaces'));
    expect(kids(adc)[0].open).toEqual({ screen: 'descriptions', target: { interface: 'ICD-IFC-0001', revision: 'ICD-IFC-0001-R1' } });
    expect(lines(kids(kids(adc)[0]))).toEqual([['AirData_Status 1.2', 'sends'], ...['L', 'C', 'R'].map((x) => [`ADC-${x}`, 'Air data computer'])]);
    expect(lines(kids(kids(fcc)[0])).slice(0, 2)).toEqual([['Air data 1', 'needs'], ['Air data 2', 'needs · optional']]);
  });

  it('three messages of one name say who publishes each, wherever they stand', () => {
    const every = walk(tree).filter((n) => n.ref?.kind === 'message');
    for (const n of every) if (n.description !== 'sends') expect(n.description, n.id).toMatch(/ADC-[LCR]/);
    const fcc2 = kids(heading(tree, 'devices')).find((n) => n.label === 'FCC-2')!;
    expect(walk([fcc2]).filter((n) => n.ref?.kind === 'message').map((n) => n.description)).toEqual(['receives from ADC-L', 'receives from ADC-C']);
  });

  it('gives every item an ID of its own, and a tooltip with its label', () => {
    const every = walk(tree);
    expect(new Set(every.map((n) => n.id)).size).toBe(every.length);
    for (const n of every) expect(n.tooltip, n.id).toContain(n.label);
  });

  it('can be pinned, and have no Add, Edit or Delete that leads nowhere', () => {
    const [node] = kids(heading(tree, 'interfaces'));
    const memory = readMemory(JSON.parse(JSON.stringify(pin(EMPTY, node.ref!))));
    expect(kids(sidebarTree(p, { pinned: memory.pinned }).find((n) => n.id === 'pinned')).map((n) => n.label)).toEqual(['ADC-500 air data']);
    expect((['add', 'edit', 'delete'] as const).map((a) => actionFor(a, node))).toEqual([undefined, undefined, undefined]);
    expect(actionFor('add', heading(tree, 'interfaces')!)).toBeUndefined();
  });

  it('count the findings that lead to them', () => {
    const f = { devices: [], targets: [{ label: '', action: 'Open', screen: 'messages', target: { definition: 'ICD-DEF-0001' } }, { label: '', action: 'Open', screen: 'devices', target: { interface: 'ICD-IFC-9999' } }] } as unknown as Finding;
    expect(recordsIn(p, f)).toEqual([{ kind: 'definition', id: 'ICD-DEF-0001' }]);
  });
});

describe('a project with nothing shared', () => {
  const plain = sampleProject();
  const { definitions, interfaces, messages, subscriptions, realizations } = toInstances(sampleDesign());
  const migrated = { ...plain, records: { definitions, interfaces, messages, subscriptions, realizations } } as Project;
  const bare = (nodes: Node[]) => walk(nodes).map(({ children: _children, ...n }) => n);

  it('has the tree, the index and the places it had before', () => {
    expect(bare(sidebarTree(migrated))).toEqual(bare(sidebarTree(plain)));
    expect(objectIndex(migrated).search('', Infinity)).toEqual(objectIndex(plain).search('', Infinity));
    expect(nameOf(migrated, { kind: 'route', id: 'ICD-MSG-0142' })).toBe('AirData_Status');
  });

  it('is as quick with many messages', () => {
    const big = largeProject(300);
    const records = { definitions: big.messages.map((m) => ({ id: `D-${m.id}`, revisions: [{ ...m, id: `D-${m.id}-R1`, label: '1', state: 'working', encodings: [] }] })), interfaces: [], messages: big.messages.map((m) => ({ id: m.id, definition: `D-${m.id}-R1` })), subscriptions: [], realizations: [] };
    const start = performance.now();
    kids(heading(sidebarTree({ ...big, records } as unknown as Project), 'messages'));
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('Find Object', () => {
  const index = objectIndex(p);
  const of = (kind: Entry['kind']) => index.search('', Infinity).shown.filter((e) => e.kind === kind);

  it('finds definitions, interfaces and their revisions by name and ID', () => {
    expect(of('Definition').map((e) => [e.name, e.id, e.parent])).toEqual([['AirData_Status', 'ICD-DEF-0001', '1.2 released'], ['AirData_Status 1.2', 'ICD-DEF-0001-R1', 'released · 3 instances']]);
    expect(index.search('fcc-700 air data').shown[0]).toMatchObject({ kind: 'Description', id: 'ICD-IFC-0002' });
    expect(index.search('ICD-IFC-0001-R1').shown[0]).toMatchObject({ name: 'ADC-500 air data 1.2', parent: 'released · 3 LRUs' });
  });

  it('tells three messages of one name apart by their publisher', () => {
    expect(index.search('AirData_Status ADC-C').shown.filter((e) => e.kind === 'Message').map((e) => [e.id, e.parent])).toEqual([['ICD-MSG-0202', 'Air data · published by ADC-C']]);
    expect(of('Frame').map((e) => e.parent)).toEqual(['CAN-A › ADC-L.AirData_Status', 'CAN-B › ADC-C.AirData_Status', 'CAN-C › ADC-R.AirData_Status']);
  });

  it('leads to places that exist, and to items of the side bar', () => {
    const ids = new Set(walk(tree).map((n) => n.id));
    for (const e of index.search('', Infinity).shown) {
      if (e.place.screen !== 'software') expect(missingParts(p, { ...e.place, screen: e.place.screen as ScreenId }), e.key).toEqual([]);
      expect(ids.has(e.node!), `${e.key} ${e.node}`).toBe(true);
    }
  });
});

describe('links to shared records', () => {
  it('go through the address and back', () => {
    const target = { definition: 'ICD-DEF-0001', revision: 'ICD-DEF-0001-R1' };
    expect(parseHash(href('messages', undefined, target))).toEqual({ screen: 'messages', param: undefined, target });
  });
  it('are made from an ID, and say where they lead', () => {
    expect(addressOf(p, 'messages', 'ICD-DEF-0001-R1')).toEqual({ target: { definition: 'ICD-DEF-0001', revision: 'ICD-DEF-0001-R1' } });
    expect(addressOf(p, 'devices', 'ICD-IFC-0002')).toEqual({ target: { interface: 'ICD-IFC-0002' } });
    expect(placeText(p, { screen: 'devices', target: { interface: 'ICD-IFC-0001' } })).toBe('Installed LRUs › ADC-500 air data 1.2');
    expect(placeText(p, { screen: 'messages', param: 'ICD-MSG-0203' })).toBe('Messages › ADC-R.AirData_Status');
  });
  it('name a message that nobody publishes by its ID', () => {
    const q: Project = { ...p, roles: { ...p.roles, 'ICD-MSG-0203': Object.fromEntries(Object.entries(p.roles['ICD-MSG-0203']).filter(([, r]) => r !== 'P')) } };
    expect(placeText(q, { screen: 'messages', param: 'ICD-MSG-0203' })).toBe('Messages › AirData_Status (ICD-MSG-0203)');
    expect(walk(sidebarTree(q)).filter((n) => n.description?.startsWith('nobody'))).toEqual([]);
  });
  it('say what is gone', () => {
    expect(missingParts(p, { screen: 'messages', target: { definition: 'ICD-DEF-0009' } })).toMatchObject([{ kind: 'definition', main: true }]);
    expect(missingParts(p, { screen: 'devices', target: { interface: 'ICD-IFC-0001', revision: 'ICD-IFC-0001-R9' } })).toMatchObject([{ kind: 'revision', main: false }]);
  });
});
