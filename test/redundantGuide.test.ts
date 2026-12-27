import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { designOf } from '../src/core/stored/migrate';
import { stored } from '../src/core/stored/names';
import { runChecks } from '../src/core/checks';
import { install, setValue, transmit, upgrade, wire } from '../src/core/instances/installations';
import { editDefinition, editInterface, reviseFrom } from '../src/core/instances/revisions';
import type { InstanceDesign } from '../src/core/instances/types';
import { subscribe } from '../src/core/instances/subscriptions';
import { effective } from '../src/core/instances/values';
import { recordsOf } from '../src/core/sharedRecords';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { done, giver } from './instances/fixtures';
import { inStore } from './instances/withView';

/** The steps of docs/redundant-lrus.md, on the example it starts from. What the guide says that the checks report is what they report. */

const guide = readFileSync('docs/redundant-lrus.md', 'utf8').replace(/\s+/g, ' ');
const start = (): InstanceDesign => {
  const p = redundantExample();
  const { roles: _roles, records: _records, ...rest } = designOf(stored(p)) as unknown as InstanceDesign & { roles?: unknown; records?: unknown };
  return { ...rest, ...recordsOf(p) } as InstanceDesign;
};
const errors = (d: InstanceDesign) => runChecks(inStore(d)).findings.filter((f) => f.level === 'Error' || f.level === 'Warning').map((f) => f.text);
const idOf = (d: InstanceDesign, name: string) => d.devices.find((x) => x.name === name)!.id;
const unsaid = (texts: string[]) => texts.filter((t) => !guide.includes(t));
const ADCS = ['ADC-L', 'ADC-C', 'ADC-R'];
const FCCS = ['FCC-1', 'FCC-2', 'FCC-3', 'FCC-4'];
const rates = (d: InstanceDesign) => d.realizations.map((r) => effective(d, r, r.frames[0], 'rateHz').value);

/** Revision 1.3 with twice the rate, and the interface that sends it. Nobody uses either yet. */
function next(d: InstanceDesign, newId: ReturnType<typeof giver>) {
  d = done(reviseFrom(d, 'ICD-DEF-0001-R1', '1.3', newId));
  const definition = d.definitions[0].revisions[1].id;
  d = done(editDefinition(d, definition, (c) => { c.encodings[0].frames[0].rateHz = 100; return c; }, newId));
  d = done(reviseFrom(d, 'ICD-IFC-0001-R1', '1.3', newId));
  const sends = d.interfaces[0].revisions[1].id;
  d = done(editInterface(d, sends, (c) => { c.outputs[0].definition = definition; return c; }, newId));
  return { d, definition, sends };
}

describe('the guide to redundant LRUs', () => {
  it('names buttons, panels and steps as the screens do', () => {
    const code = ['src/webview', 'src/core', 'src/extension'].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((x) => /\.tsx?$/.test(x)).map((x) => readFileSync(`${dir}/${x}`, 'utf8'))).join('\n');
    // A name with an LRU, a value or a revision in it is put together on the screen.
    const made: Record<string, string> = {
      'Delete ADC-S': 'Delete {id}',
      'Combine ADC-L with others': 'Combine {id} with others', 'Let each LRU set its frame ID': 'Let each LRU set its {SETTING', 'Take the description off ADC-C': 'Take the description off {name}',
      'Set ID or rate for ADC-C only': 'Set ID or rate for {nameOf(d, m)} only', 'Use specified 0x18F': "Use {specified ? 'specified' : 'shared'} {v.inherited}", 'Change 1.3, which is in work': "Change ${inThere}, which ${working.length === 1 ? 'is' : 'are'} in work", 'Make revision 1.3 with this change': 'Make revision ${labelFor(changes[0])} with this change',
      'Use 0x190': 'Use {', 'Wire CAN2 of FCC-1 to CAN-B as well': 'Wire ${port.name} of ${here} to ${on} as well', 'Apply with this error open': 'Apply with {errors', 'Upgrade 4 LRUs': 'Upgrade ', 'Share for 6 LRUs': 'Share for {plural(', 'It is from ADC-L': 'It is from {from(m)}', 'All are from ADC-L': 'All are from {from(m)}',
    };
    const data = ['Air data 1', 'Air data 2', 'AirData_Status 1', 'ADC-500 air data', 'FCC-700 air data'];
    // What a paragraph or a bullet begins with is a heading, and no name.
    const heads = ['One value of one LRU', 'Another revision for one LRU', 'The page of an LRU'];
    const said = [...guide.matchAll(/(- )?\*\*(.+?)\*\*/g)].filter((m) => !(m[1] && m[2].endsWith('.'))).map((m) => m[2]);
    const names = said.filter((x) => !x.endsWith('?') && !data.includes(x) && !heads.includes(x)).map((x) => x.replace(/\.$/, ''));
    expect(names.filter((x) => !code.includes(made[x] ?? x))).toEqual([]);
  });
  it('a cut wire', () => {
    const d = start();
    const found = errors(done(wire(d, idOf(d, 'ADC-C'), 'P1', '')));
    expect(unsaid(found)).toEqual([]);
  });
  it('a fourth LRU', () => {
    const newId = giver();
    let d = start();
    d = done(install(d, { name: 'ADC-S', title: 'Air data computer', typeId: 'ICD-LRU-0001', interfaceRevision: 'ICD-IFC-0001-R1', diagram: { x: 0, y: 0 } }, newId));
    expect(unsaid(errors(d))).toEqual([]);
    const [fcc, message] = [d.devices.find((x) => x.name === 'FCC-1')!, d.messages.at(-1)!.id];
    const input = d.interfaces.flatMap((x) => x.revisions).find((r) => r.id === fcc.interfaceRevision)!.inputs[1].id;
    const read = (x: InstanceDesign) => done(subscribe(x, { device: fcc.id, messageId: message, input }));
    const on = (x: InstanceDesign, bus: string) => done(transmit(done(wire(x, idOf(x, 'ADC-S'), 'P1', bus)), message, { bus, port: 'P1' }, newId));
    // Without the first step of the guide.
    const astray = errors(read(on(d, 'ICD-BUS-0001'))).filter((x) => x.includes('at CAN2 only'));
    expect(astray).toHaveLength(1);
    expect(unsaid(astray)).toEqual([]);
    d = on(done(wire(d, fcc.id, fcc.ports.find((x) => x.name === 'CAN2')!.id, 'ICD-BUS-0002')), 'ICD-BUS-0002');
    const clash = errors(d);
    expect(clash.some((x) => x.includes('0x18F'))).toBe(true);
    d = done(setValue(d, d.realizations.at(-1)!.frames[0].id, 'address', { address: '0x190' }));
    expect(errors(d)).toContain('Published on CAN-B but no LRU is a receiver of it.');
    expect(errors(read(d)).sort()).toEqual(['2 ports have no connector pins yet.', '3 of 6 signals are not mapped to Flight software.']);
  });
  it('the message for all, receivers first', () => {
    const newId = giver();
    const made = next(start(), newId);
    let d = done(reviseFrom(made.d, 'ICD-IFC-0002-R1', '1.1', newId));
    const reads = d.interfaces[1].revisions[1].id;
    d = done(editInterface(d, reads, (c) => { for (const i of c.inputs) i.accepts.push(made.definition); return c; }, newId));
    d = done(upgrade(d, FCCS.map((x) => idOf(d, x)), reads, newId));
    expect(rates(d)).toEqual([50, 50, 50]);
    d = done(upgrade(d, ADCS.map((x) => idOf(d, x)), made.sends, newId));
    expect(rates(d)).toEqual([100, 100, 100]);
    expect(errors(d)).toEqual([]);
  });
  it('the message for one', () => {
    const newId = giver();
    const { d, sends } = next(start(), newId);
    const one = done(upgrade(d, [idOf(d, 'ADC-C')], sends, newId));
    expect(rates(one)).toEqual([50, 100, 50]);
    expect(unsaid(errors(one))).toEqual([]);
  });
});
