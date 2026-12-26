import { NOT_SUBSCRIBED } from '../src/webview/lib/subscribeGuard';
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bindingsToCsv, BINDING_HEADER, readCsv } from '../src/webview/lib/bindings/csv';
import { searchAll } from '../src/webview/lib/bindings/search';
import { addBinding, addTarget, OBSERVED } from '../src/webview/lib/bindings/edit';
import { pathsOfLru, type SignalPath } from '../src/webview/lib/bindings/paths';
import { parseCsv, toCsv } from '../src/webview/lib/csv';
import { mappingsToCsv } from '../src/webview/lib/softwareCsv';
import { readFile } from '../src/webview/lib/sheets/files';
import { csvFiles, sheetsOf, xlsxFile } from '../src/webview/lib/sheets/workbook';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, SignalBinding, SoftwareMapping } from '../src/webview/model/types';
import { analogProject, surfaceSignal } from './analogFixture';
import { plan, planCsv } from './sheetFixture';

/* Step 8 of docs/design/signal-bindings.md: the CSV of bindings and of software, by path. */

const FCC = 'FCC-A', UID = 'ICD-DEV-0004', CAS = 'ICD-SIG-0611', SUB = 'ICD-SUB-0142-0004';
/** The sample with a second port of FCC-A on CAN-A, so that it gets the airspeed by two paths. */
const sample = (): Project => {
  const p = sampleProject();
  return { ...p, devices: p.devices.map((d) => (d.id === FCC ? { ...d, ports: [...d.ports, { id: 'P2', name: 'CAN2', bus: 'CAN-A' }] } : d)) };
};
// The first port was never saved, so it is called by its name.
const [P1, P2] = ['CAN1', 'P2'];
const CAN = { subscriptionId: SUB, frameId: 'ICD-PHY-0301-F1', port: P1 };
const LABEL = { subscriptionId: SUB, frameId: 'ICD-PHY-0301-F1', port: P2 };
const GONE = { subscriptionId: SUB, frameId: 'ICD-PHY-0399-F1', port: P1 };

const variable = (more: Partial<SoftwareMapping> = {}): SoftwareMapping => ({ device: FCC, signalId: CAS, variable: 'adc_in.cas', type: 'float32', requirement: 'SRS-1', ...more });
/** The sample with these variables for the airspeed of FCC-A, and no other for it. */
const withCas = (...of: SoftwareMapping[]): Project => {
  const p = sample();
  return { ...p, mappings: [...p.mappings.filter((m) => !(m.device === FCC && m.signalId === CAS)), ...of] };
};
/** Two variables with a software unit, one for each path, and a bench target with bindings. */
function full(): { p: Project; hil: string } {
  const made = addTarget(withCas(
    variable({ ...CAN, variable: 'adc_in.cas_can', unit: 'm/s', simulation: 'SIM_CAS' }),
    variable({ ...LABEL, variable: 'adc_in.cas_429' }),
  ), { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' });
  const hil = made.id!;
  const bind = (p: Project, more: Partial<SignalBinding> & { path: string }) => addBinding(p, { target: hil, device: UID, signalId: CAS, ...more }).project!;
  let p = bind(made.project!, { ...CAN, path: 'BENCH_CAN', type: 'float32', unit: 'm/s', requirement: 'BR-1\n"two", lines', alternates: ['OLD', 'OLDER'], note: 'kept' });
  p = bind(p, { ...LABEL, path: 'BENCH_429' });
  p = bind(p, { ...GONE, path: 'BENCH_ASIDE', type: 'float32' });
  p = bind(p, { subscriptionId: SUB, unassigned: true, path: 'BENCH_NOBODY' });
  return { p, hil };
}

const unchanged = (p: Project, device: string) => {
  const read = readCsv(p, device, bindingsToCsv(p, device));
  expect([read.changes, read.refused]).toEqual([[], []]);
  expect(read.project).toBe(p);
};
const table = (p: Project, device = FCC) => {
  const [head, ...rows] = parseCsv(bindingsToCsv(p, device));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};
const ofCas = (p: Project) => table(p).filter((r) => r.signal_id === CAS);
const casPaths = (p: Project): SignalPath[] => pathsOfLru(p, FCC).filter((x) => x.value.signal.id === CAS).flatMap((x) => x.paths);
const variables = (p: Project) => p.mappings.filter((m) => m.device === FCC && m.signalId === CAS).map((m) => [m.variable, m.frameId, m.port, m.unit]);
const csv = (head: string[], ...rows: string[][]) => toCsv([head, ...rows]);

describe('a round trip of the CSV of bindings', () => {
  it('has a row for each path with frame, port and bus, and changes nothing: two paths, a port, a unit', () => {
    const { p } = full();
    expect(bindingsToCsv(p, FCC).split('\n')[0]).toBe(BINDING_HEADER.join(','));
    expect(ofCas(p).map((r) => [r.target, r.bus, r.frame, r.port, r.path, r.unit])).toEqual([
      ['fsw', 'CAN-A', CAN.frameId, P1, 'adc_in.cas_can', 'm/s'],
      ['sim', 'CAN-A', CAN.frameId, P1, 'SIM_CAS', ''],
      ['hil', 'CAN-A', CAN.frameId, P1, 'BENCH_CAN', 'm/s'],
      ['fsw', 'CAN-A', LABEL.frameId, P2, 'adc_in.cas_429', ''],
      ['hil', 'CAN-A', LABEL.frameId, P2, 'BENCH_429', ''],
      ['hil', 'set aside', GONE.frameId, P1, 'BENCH_ASIDE', ''],
      ['hil', 'not assigned', '', '', 'BENCH_NOBODY', ''],
    ]);
    for (const d of p.devices) unchanged(p, d.id);
  });

  it('changes nothing with names that are not assigned, marked or not, and set aside', () => {
    for (const more of [{ unassigned: true as const, subscriptionId: SUB }, { subscriptionId: SUB }, {}, GONE]) {
      const p = withCas(variable({ ...more, unit: 'm/s', simulation: 'S' }));
      const own = ofCas(p).filter((r) => r.path === 'adc_in.cas');
      expect(own.map((r) => [r.bus, r.frame])).toEqual([[more === GONE ? 'set aside' : 'unassigned' in more ? 'not assigned' : '', more === GONE ? GONE.frameId : '']]);
      unchanged(p, FCC);
    }
  });

  it('changes nothing for an analog channel', () => {
    const base = analogProject();
    const lru = base.devices.find((d) => pathsOfLru(base, d.id).some((x) => x.value.signal.id === surfaceSignal.id && x.paths.some((y) => y.channel && y.port)))!;
    const path = pathsOfLru(base, lru.id).flatMap((x) => x.paths).find((x) => x.channel && x.port)!;
    const p: Project = { ...base, mappings: [...base.mappings.filter((m) => !(m.device === lru.id && m.signalId === surfaceSignal.id)), { device: lru.id, signalId: surfaceSignal.id, variable: 'ai.surface', type: 'float', requirement: '', subscriptionId: path.subscriptionId, frameId: path.frameId, port: path.port }] };
    expect(table(p, lru.id).find((r) => r.path === 'ai.surface')).toMatchObject({ frame: path.frameId, port: path.port });
    unchanged(p, lru.id);
  });

  it('writes what another file says to the path that it names, and to no other', () => {
    const { p } = full();
    const text = csv(['signal_id', 'source', 'frame', 'port', 'target', 'path'],
      [CAS, 'ADC-1', LABEL.frameId, P2, 'fsw', 'new.a429'], [CAS, 'ADC-1', LABEL.frameId, P2, 'hil', 'NEW_429']);
    const read = readCsv(p, FCC, text);
    expect(read.refused).toEqual([]);
    expect(variables(read.project)).toEqual([['adc_in.cas_can', CAN.frameId, P1, 'm/s'], ['new.a429', LABEL.frameId, P2, undefined]]);
    expect(read.project.signalBindings!.map((b) => b.path).sort()).toEqual(['BENCH_ASIDE', 'BENCH_CAN', 'BENCH_NOBODY', 'NEW_429']);
  });

  it('gives a new record its path, subscription and port', () => {
    const made = addTarget(withCas(), { key: 'hil', name: 'Bench HIL', kind: 'software', names: 'target' });
    const read = readCsv(made.project!, FCC, csv(['signal_id', 'frame', 'port', 'target', 'path'], [CAS, LABEL.frameId, P2, 'fsw', 'v2'], [CAS, CAN.frameId, P1, 'hil', 'H1']));
    expect(read.refused).toEqual([]);
    expect(read.project.mappings.find((m) => m.variable === 'v2')).toMatchObject(LABEL);
    // The first port had no ID, and gets the one it will be stored under.
    expect(read.project.signalBindings![0]).toMatchObject({ ...CAN, port: 'P1', path: 'H1' });
    expect(read.project.devices.find((d) => d.id === FCC)!.ports[0].id).toBe('P1');
  });

  it('refuses a bus that is not that of the frame, a frame that is not there, and a change of a name without a path', () => {
    const { p } = full();
    const head = ['signal_id', 'source', 'bus', 'frame', 'port', 'target', 'path'];
    const read = readCsv(p, FCC, csv(head,
      [CAS, 'ADC-1', 'CAN-B', CAN.frameId, P1, 'fsw', 'x'],
      [CAS, 'ADC-1', '', 'a frame', P1, 'fsw', 'x'],
      [CAS, 'ADC-1', 'not assigned', '', '', 'hil', 'RENAMED'],
      [CAS, 'ADC-1', 'set aside', GONE.frameId, P1, 'hil', 'RENAMED']));
    expect(read.refused.map((r) => r.row)).toEqual([2, 3, 4, 5]);
    expect(read.refused[0].why).toBe(`The frame ${CAN.frameId} is on CAN-A, and the row says CAN-B.`);
    expect(read.refused[1].why).toContain(`frame ${CAN.frameId}, port ${P1}`);
    expect(read.refused[2].why).toContain('not assigned');
    expect(read.refused[3].why).toContain('set aside');
    expect(read.project).toBe(p);
  });
});

describe('a file of 0.0.28 or older, without path columns', () => {
  const HEAD_028 = ['lru', 'signal_id', 'signal', 'source', 'target', 'field', 'path', 'type', 'unit', 'requirement', 'alternates'];
  const one = () => pathsOfLru(sample(), FCC).find((x) => x.paths.length === 1)!;

  it('applies where exactly one path fits, and writes it', () => {
    const { value, paths: [path] } = one();
    const p: Project = { ...sample(), mappings: [] };
    const source = value.subscription === undefined ? '' : table(p).find((r) => r.signal_id === value.signal.id)!.source;
    const read = readCsv(p, FCC, csv(HEAD_028, [FCC, value.signal.id, '', source, 'fsw', 'value', 'v1', 'float32', '', '', '']));
    expect(read.refused).toEqual([]);
    expect(read.project.mappings).toEqual([expect.objectContaining({ variable: 'v1', frameId: path.frameId, ...(path.port ? { port: path.port } : {}) })]);
    // The older form, of one LRU.
    const older = readCsv(p, FCC, csv(['signal_id', 'variable'], [value.signal.id, 'v2']));
    expect(older.refused).toEqual([]);
    expect(older.project.mappings).toEqual([expect.objectContaining({ variable: 'v2', frameId: path.frameId })]);
  });

  it('is refused with the row number and the paths to choose from where several fit', () => {
    const p = withCas(variable());
    for (const [device, text] of [
      [FCC, csv(HEAD_028, [FCC, CAS, '', 'ADC-1', 'fsw', 'value', 'other', 'float32', '', '', ''])],
      [FCC, csv(['signal_id', 'variable'], [CAS, 'other'])],
    ]) {
      const read = readCsv(p, device, text);
      expect(read.project).toBe(p);
      expect(read.refused.map((r) => r.row)).toEqual([2]);
      expect(read.refused[0].why).toContain(`CAN-A at ${casPaths(p)[0].portName} (frame ${CAN.frameId}, port ${P1}) or `);
      expect(read.refused[0].why).toContain(`(frame ${LABEL.frameId}, port ${P2})`);
    }
  });

  it('is refused where nothing carries the signal and it has a name, and an empty row about no name changes nothing', () => {
    const p: Project = { ...withCas(), realizations: sample().realizations.filter((r) => !r.frames.some((x) => x.id === CAN.frameId)), records: undefined };
    const row = (path: string) => csv(HEAD_028, [FCC, CAS, '', 'ADC-1', 'fsw', 'value', path, '', '', '', '']);
    expect(casPaths(p)).toEqual([]);
    const named: Project = { ...p, mappings: [...p.mappings, variable()] };
    expect(readCsv(named, FCC, row('v')).refused).toEqual([{ row: 2, why: `${CAS} has no path at FCC-A yet: no frame carries it there.` }]);
    const empty = readCsv(withCas(), FCC, row(''));
    expect([empty.changes, empty.refused]).toEqual([[], []]);
  });
});

describe('the CSV of software of earlier versions', () => {
  it('round trip changes nothing where the two paths have one variable or each its own', () => {
    for (const p of [full().p, withCas(variable(CAN), variable(LABEL)), withCas(variable())]) {
      const read = readCsv(p, FCC, mappingsToCsv(p, FCC));
      expect(read.changes).toEqual([]);
      expect(read.project).toBe(p);
    }
  });
});

describe('what an observer had from before', () => {
  it('keeps its transmission until the file changes it', () => {
    const made = addTarget(sampleProject(), { key: 'fti', name: 'Recorder', kind: 'observer', names: 'target' });
    const old = addBinding(made.project!, { target: made.id!, device: UID, signalId: CAS, subscriptionId: SUB, path: 'CH1', via: 'ICD-PHY-0301', ...OBSERVED }).project!;
    unchanged(old, FCC);
    const read = readCsv(old, FCC, bindingsToCsv(old, FCC).replace('CH1', 'CH2'));
    expect(read.project.signalBindings![0]).toMatchObject({ path: 'CH2', frameId: CAN.frameId, port: 'P1' });
    expect(read.project.signalBindings![0].via).toBeUndefined();
  });
});

describe('the whole sample, out and into an empty project', () => {
  /** A name of each kind: marked, on one path, from before with no path, set aside, and one with a software unit. */
  function kinds(): Project {
    const p = sampleProject();
    const [marked, unit, aside] = p.mappings.filter((m) => m.device === 'FCC-A');
    return {
      ...p, mappings: p.mappings.map((m) => (m === marked ? { ...m, unassigned: true as const, subscriptionId: SUB }
        : m === unit ? { ...m, unit: 'ft' }
          : m === aside ? { ...m, subscriptionId: SUB, frameId: 'ICD-PHY-0399-F1', port: 'P1' } : m))
        // Nothing carries it, so it has no path and no mark.
        .concat({ device: 'ADC-1', signalId: 'ICD-SIG-0651', variable: 'nowhere', type: 'boolean', requirement: '' }),
    };
  }
  /** What is the same after the way out and back. */
  const brief = (p: Project) => p.mappings.map((m) => ({ device: m.device, signalId: m.signalId, variable: m.variable, type: m.type, requirement: m.requirement, unit: m.unit ?? '', simulation: m.simulation ?? '', unassigned: !!m.unassigned, frameId: m.frameId ?? '' }))
    .sort((a, b) => (JSON.stringify([a.device, a.signalId]) < JSON.stringify([b.device, b.signalId]) ? -1 : 1));

  it.each(['workbook', 'CSV files'])('loses nothing as a %s', async (kind) => {
    const p = kinds();
    const sheets = sheetsOf(p);
    const files = kind === 'workbook' ? [await readFile('x.xlsx', (await xlsxFile('x', sheets)).bytes as Uint8Array)]
      : await Promise.all(csvFiles(sheets).map((f) => readFile(f.name, new TextEncoder().encode(f.bytes as string))));
    // Into the project it came from nothing changes.
    const same = plan(p, files);
    expect(same.project).toBe(p);
    const got = plan(emptyProject(), files);
    // The sample has receivers of messages that are not available. No new ones are made, and each row says so (#311).
    const told = new Set(got.notes.filter((x) => x.what === NOT_SUBSCRIBED).map((x) => x.place));
    expect(told.size).toBeGreaterThan(0);
    expect(got.rows.filter((r) => r.state !== 'new' && !(r.state === 'out' && told.has(r.place)))).toEqual([]);
    const onPath = (m: ReturnType<typeof brief>[number]) => ({ ...m, frameId: '' });
    // A name from before is written on the one path it is read on, and one that nothing carries gets the mark.
    const after = brief(got.project);
    expect(after.map(onPath)).toEqual(brief(p).map((m) => onPath(m.variable === 'nowhere' ? { ...m, unassigned: true } : m)));
    expect(after.filter((m) => m.frameId === 'ICD-PHY-0399-F1')).toHaveLength(1);
    expect(after.filter((m) => m.unit === 'ft')).toHaveLength(1);
    expect(got.notes.map((n) => n.what)).toContain('Names that are not assigned');
  });

  it('changes no unit where the sheet has no column for it', async () => {
    const p = kinds();
    const got = await planCsv(p, { Software: `LRU,Signal ID,Variable,Type\nFCC-A,ICD-SIG-0612,adc_in.baro_alt_ft,float32\n` });
    expect(got.project.mappings.find((m) => m.unit === 'ft')).toBeTruthy();
  });
});

describe('the CSV of bindings, into a project without the names', () => {
  it('makes the names that are not assigned and those set aside again', () => {
    const { p } = full();
    const text = bindingsToCsv(p, FCC);
    const bare: Project = { ...p, mappings: p.mappings.filter((m) => m.signalId !== CAS || m.device !== FCC), signalBindings: [] };
    const read = readCsv(bare, FCC, text);
    expect(read.refused).toEqual([]);
    const brief = (x: Project) => x.signalBindings!.map((b) => [b.path, b.frameId ?? '', !!b.unassigned]).sort();
    expect(brief(read.project)).toEqual(brief(p));
    expect(read.project.signalBindings!.length).toBe(4);
  });

  it('says how many names are set aside for a frame that the LRU does not have, as after a slip in an ID', () => {
    const p = withCas();
    const read = readCsv(p, FCC, csv(['signal_id', 'source', 'target', 'frame', 'port', 'path'], [CAS, 'ADC-1', 'fsw', 'ICD-PHY-9999-F1', P1, 'v']));
    expect(read.refused).toEqual([]);
    expect(read.project.mappings.find((m) => m.variable === 'v')).toMatchObject({ frameId: 'ICD-PHY-9999-F1' });
    expect(read.note).toContain('One name is for a frame or port that the LRU does not get the signal by, and is set aside.');
  });

  it('takes a name as not assigned where nothing carries the signal, and says how many and why', () => {
    const p: Project = { ...withCas(), realizations: sample().realizations.filter((r) => !r.frames.some((x) => x.id === CAN.frameId)), records: undefined };
    for (const text of [csv(['signal_id', 'target', 'path'], [CAS, 'fsw', 'v']), csv(['signal_id', 'variable'], [CAS, 'v'])]) {
      const read = readCsv(p, FCC, text);
      expect(read.refused).toEqual([]);
      expect(read.project.mappings.find((m) => m.variable === 'v')).toMatchObject({ unassigned: true });
      expect(read.note).toContain('One name is taken as not assigned');
    }
  });
});

describe('the search', () => {
  it('finds a name with its path, also one that is on none', () => {
    const { p } = full();
    const found = (s: string) => searchAll(p, s).map((h) => [h.text, h.where]);
    expect(found('adc_in.cas_429')).toEqual([['adc_in.cas_429', 'FCC-A by CAN-A at CAN2']]);
    expect(found('bench_can')).toEqual([['BENCH_CAN', 'FCC-A by CAN-A at CAN1']]);
    expect(found('bench_nobody')).toEqual([['BENCH_NOBODY', 'FCC-A, not assigned']]);
    expect(found('bench_aside')).toEqual([['BENCH_ASIDE', 'FCC-A, set aside']]);
    expect(searchAll(p, 'BENCH_429')[0]).toMatchObject({ param: `FCC-A~${CAS}`, target: { message: 'ICD-MSG-0142' } });
  });
});

describe('a unit that is stored on a signal without one', () => {
  it('goes out and is read back where it is unchanged, and a new one is refused', () => {
    const { p: start, hil } = full();
    const p: Project = { ...start, signals: start.signals.map((s) => (s.id === CAS ? { ...s, type: 'bool' as const, unit: undefined } : s)) };
    unchanged(p, FCC);
    const [head, ...rows] = parseCsv(bindingsToCsv(p, FCC));
    const at = (name: string) => head.indexOf(name);
    const edited = rows.map((r) => r.map((c, i) => (i === at('unit') && r[at('signal_id')] === CAS && r[at('path')] === 'BENCH_429' ? 'm/s' : c)));
    const read = readCsv(p, FCC, toCsv([head, ...edited]));
    expect(read.refused.map((x) => x.why)).toEqual([expect.stringMatching(/has no unit/)]);
    expect(read.project.signalBindings!.find((b) => b.target === hil && b.path === 'BENCH_429')!.unit).toBeUndefined();
  });
});
