import { describe, expect, it } from 'vitest';
import { newImport, withFile } from '../src/webview/lib/dbc/draft';
import { exportDbc } from '../src/webview/lib/dbc/export';
import { planImport, type Choices, type Plan } from '../src/webview/lib/dbc/import';
import { parseDbc } from '../src/webview/lib/dbc/parse';
import { NOT_SUBSCRIBED } from '../src/webview/lib/subscribeGuard';
import { publishersOf, subscribersOf } from '../src/webview/lib/routing';
import { runChecks } from '../src/webview/lib/checks';
import type { Project } from '../src/webview/model/types';
import { canProject, CHOICES, countsIn, dbcText, vectors } from './dbcFixture';

const plan = (p: Project, text: string, choices: Partial<Choices> = {}) => planImport(p, 'BUS', parseDbc(text), { ...CHOICES, ...choices });
/** Answers every conflict, by kind, until none is open. */
const settle = (p: Project, text: string, by: Partial<Record<string, string>> = {}, more: Partial<Choices> = {}): Plan => {
  const answers: Record<string, string> = { ...more.answers };
  for (;;) {
    const got = plan(p, text, { ...more, answers });
    const open = got.conflicts.filter((c) => !c.choice);
    if (!open.length) {
      // Whatever was decided, the same file and the same answers then have nothing left to do.
      expect(plan(got.project, text, { ...more, answers }).project).toBe(got.project);
      return got;
    }
    for (const c of open) { const v = by[c.kind]; if (!v) throw new Error(`${c.key}: ${c.text}`); answers[c.key] = v; }
  }
};
const states = (x: Plan) => Object.fromEntries(x.rows.map((r) => [r.name, r.state]));
const classic = dbcText('classic.dbc');
const fd = dbcText('fd.dbc');
const fresh = () => settle(canProject(), classic, { table: 'apart' });
const fdBus = () => canProject({ 'Identifier length': '29-bit' }, 'CAN FD');
const message = (p: Project, name: string) => p.messages.find((m) => m.name === name)!;
const frameOf = (p: Project, name: string) => p.realizations.find((r) => r.messageId === message(p, name).id)!.frames[0];
const signal = (p: Project, name: string) => p.signals.find((s) => s.name === name)!;

describe('a file into a project without its records', () => {
  it('makes LRUs, messages, frames, layouts and roles', () => {
    const got = fresh();
    const p = got.project;
    expect(new Set(got.rows.map((r) => r.state))).toEqual(new Set(['new']));
    expect(p.devices.map((d) => [d.id, d.title])).toEqual([['ENGINE_1', 'Engine control unit'], ['DISPLAY_1', ''], ['LOGGER', '']]);
    const m = message(p, 'Engine_Speeds');
    expect(m.description).toBe('Speeds and state of the engine.\nOn two lines.');
    expect([publishersOf(p, m), subscribersOf(p, m)]).toEqual([['ENGINE_1'], ['DISPLAY_1', 'LOGGER']]);
    // Its frame gives a rate and a scale, which define it (issue 361). One that is never sent is still not defined.
    const left = got.notes.filter((n) => n.what === NOT_SUBSCRIBED).map((n) => n.text);
    expect(left.join('\n')).not.toContain('Engine_Speeds');
    expect(left).toContainEqual(expect.stringMatching(/^LOGGER cannot be a receiver of Orphan\. It is not completely defined\. Logical: .* rate/));
    expect(frameOf(p, 'Engine_Speeds')).toMatchObject({ address: '0x100', payloadBytes: 8, rateHz: 50 });
    expect(signal(p, '[N1_Speed]')).toMatchObject({ type: 'float', unit: '%', min: 0, max: 130, description: 'Speed of the "low" spool' });
    expect(signal(p, '[Speeds_Valid]').type).toBe('bool');
    expect(signal(p, '[Start_Count]').type).toBe('uint');
    expect(p.subsystems.map((s) => s.name)).toEqual(['From DBC']);
    // The new LRUs get it too (#381).
    expect(p.devices.map((d) => d.subsystemId)).toEqual(p.devices.map(() => p.subsystems[0].id));
  });

  it('gives the chosen subsystem to the new LRUs, and those that exist keep theirs (#381)', () => {
    const base = canProject();
    const p: Project = { ...base, subsystems: [{ id: 'SUB-1', name: 'Engines' }, { id: 'SUB-2', name: 'Displays' }], devices: [...base.devices, { id: 'DISPLAY_1', title: '', ports: [], diagram: { x: 0, y: 0 }, subsystemId: 'SUB-2' } as Project['devices'][number]] };
    const got = settle(p, classic, { table: 'apart' }, { subsystem: 'SUB-1' }).project;
    expect(Object.fromEntries(got.devices.map((d) => [d.id, d.subsystemId]))).toMatchObject({ ENGINE_1: 'SUB-1', LOGGER: 'SUB-1', DISPLAY_1: 'SUB-2' });
  });

  it('invents nothing the file does not have', () => {
    const p = fresh().project;
    for (const f of p.realizations.flatMap((r) => r.frames)) expect(f).not.toHaveProperty('priority');
    for (const s of p.signals) for (const k of ['resolution', 'rateHz', 'accuracy', 'maxRate', 'validWhen', 'latencyMs', 'endToEndMs', 'staleAfter', 'owner'] as const) expect(s[k], `${s.name} ${k}`).toBeUndefined();
    expect(signal(p, '[Vib_Front]').range).toBeUndefined();
    expect(frameOf(p, 'Orphan').rateHz).toBe(0);
    expect(publishersOf(p, message(p, 'Orphan'))).toEqual([]);
    const items = runChecks(p).findings.map((f) => `${f.item}: ${f.text}`).join('\n');
    expect(items).toMatch(/rate of 0 Hz/);
  });

  it('decodes the frames of cantools to the same counts and values', () => {
    for (const [name, p] of [['classic', fresh().project], ['fd', settle(fdBus(), fd).project]] as const) {
      expect(vectors[name].frames.length).toBeGreaterThan(5);
      for (const v of vectors[name].frames) {
        const f = p.realizations.flatMap((r) => r.frames).find((x) => Number(x.address) === v.id)!;
        const got = countsIn(p, f, v.data);
        expect([...got.keys()].sort()).toEqual(Object.keys(v.raw).sort());
        for (const [k, x] of got) {
          expect(x.raw, `${k} in ${v.data}`).toBe(v.raw[k]);
          expect(x.raw * (x.code.scale ?? 1) + (x.code.offset ?? 0)).toBeCloseTo(v.values[k], 9);
        }
      }
    }
  });

  it('says what of a signal is not kept, with its line', () => {
    const p = plan(canProject(), 'BU_: A\nBO_ 1 M: 2 A\n SG_ S : 0|8@1+ (0.5,0) [5|5] "V" A\nVAL_ 1 S 0 "Off" ;\n');
    expect(p.notes.map((n) => [n.line, n.what])).toEqual([[3, 'Range that cannot be used'], [4, 'Named values of a number']]);
    expect(p.rows.find((r) => r.name === 'M')!.details.map((d) => d.text).join(' ')).toMatch(/A is also a receiver of it/);
  });
});

describe('the same file again', () => {
  it('changes nothing', () => {
    const p = fresh().project;
    const again = plan(p, classic);
    expect(again.conflicts).toEqual([]);
    expect(new Set(again.rows.map((r) => r.state))).toEqual(new Set(['same']));
    expect(again.project).toBe(p);
  });
  it('changes nothing on a CAN FD bus either', () => {
    const p = settle(fdBus(), fd).project;
    expect(plan(p, fd).project).toBe(p);
  });
});

describe('an updated file', () => {
  it('changes what is different and keeps the rest with its ID', () => {
    const p = fresh().project;
    const rich: Project = { ...p, signals: p.signals.map((s) => (s.name === '[N1_Speed]' ? { ...s, owner: 'Engines', latencyMs: 40 } : s)) };
    const got = plan(rich, classic.replace('N1_Speed : 0|16@1+ (0.01,0) [0|130]', 'N1_Speed : 0|16@1+ (0.02,0) [0|140]').replace('"GenMsgCycleTime" BO_ 256 20', '"GenMsgCycleTime" BO_ 256 10'));
    expect(got.conflicts).toEqual([]);
    expect(got.rows.filter((r) => r.state !== 'same').map((r) => [r.name, r.state])).toEqual([['Engine_Speeds', 'changed']]);
    const q = got.project;
    const was = signal(rich, '[N1_Speed]');
    expect(signal(q, '[N1_Speed]')).toEqual({ ...was, max: 140, range: '0 to 140' });
    expect(frameOf(q, 'Engine_Speeds')).toMatchObject({ id: frameOf(p, 'Engine_Speeds').id, rateHz: 100 });
    expect(q.messages).toEqual(rich.messages);
    expect(q.signals.filter((s) => s.id !== was.id)).toEqual(rich.signals.filter((s) => s.id !== was.id));
    expect(q.realizations.slice(1)).toEqual(rich.realizations.slice(1));
  });
  it('keeps what is not in it, and says so', () => {
    const p = fresh().project;
    const cut = classic.replace(/BO_ 1025[\s\S]*?\n\n/, '').replace(/^ SG_ Start_Count.*\n/m, '').replace(/^BA_ .* 1025 .*\n/m, '');
    const got = plan(p, cut);
    expect(got.project).toBe(p);
    expect(got.kept).toEqual(['Orphan, 0x401']);
    expect(got.rows.find((r) => r.name === 'Engine_Speeds')!.details.map((d) => d.text)).toEqual(['[Start_Count] is in the project and not in the file. It is kept.']);
  });
  it('gives a moved message its new ID when the person says that it is the same one', () => {
    const p = fresh().project;
    const moved = classic.replaceAll(' 768 ', ' 769 ');
    expect(plan(p, moved).rows.find((r) => r.name === 'Vibration')!.state).toBe('conflict');
    expect(plan(p, moved).project).toBe(p);
    const q = settle(p, moved, { moved: 'move' }).project;
    expect(frameOf(q, 'Vibration')).toEqual({ ...frameOf(p, 'Vibration'), address: '0x301' });
  });
});

describe('what cannot be represented', () => {
  const got = plan(canProject({ 'Identifier length': '11-bit' }), dbcText('awkward.dbc'));
  const row = (name: string) => got.rows.find((r) => r.name === name)!;
  it.each([
    ['Muxed', /Page is a multiplexer/], ['Both_Orders', /Motorola_Word is in Motorola order and Intel_Word in Intel order/], ['Overlapping', /Second overlaps First/], ['Too_Long', /goes past the 2 bytes/],
    ['Long_Id', /has 29 bits, and BUS is set to 11-bit IDs/], ['Zero_Factor', /factor of zero/],
  ])('is left out whole, with the reason: %s', (name, why) => {
    expect(row(name).state).toBe('out');
    expect(row(name).details.map((d) => d.text).join(' ')).toMatch(why);
    expect(got.project.messages.map((m) => m.name)).not.toContain(name);
  });
  it('does not keep the rest from being taken', () => expect(got.project.messages.map((m) => m.name)).toEqual(['Good']));
  it('holds a frame of more than 8 bytes back from a classic bus', () => {
    expect(states(plan(canProject({ 'Identifier length': '29-bit' }), fd))).toMatchObject({ Position: 'out', Attitude: 'out' });
  });
});

describe('conflicts', () => {
  const two = (a: string, b: string) => `BU_: A B\nBO_ 1 One: 1 A\n SG_ State : 0|2@1+ (1,0) [0|0] "" B\nBO_ 2 Two: 1 A\n SG_ State : 0|2@1+ (1,0) [0|0] "" B\nVAL_ 1 State ${a} ;\nVAL_ 2 State ${b} ;\n`;
  it('shows two signals of one name with other named values', () => {
    const got = plan(canProject(), two('0 "Off" 1 "On"', '0 "On" 1 "Off"'));
    expect(got.conflicts).toMatchObject([{ kind: 'table', line: 6, text: 'State has different named values in One and Two.' }]);
    expect(states(got)).toMatchObject({ One: 'conflict', Two: 'conflict' });
    expect(got.project.messages).toEqual([]);
    expect(settle(canProject(), two('0 "Off" 1 "On"', '0 "On" 1 "Off"'), { table: 'apart' }).project.signals.map((s) => [s.name, s.range])).toEqual([['[One State]', 'Off, On'], ['[Two State]', 'On, Off']]);
  });
  it('does not where the values are the same', () => expect(plan(canProject(), two('0 "Off" 1 "On"', '1 "On" 0 "Off"')).conflicts).toEqual([]));

  const p = fresh().project;
  it('asks about another name at the same ID', () => {
    const other = classic.replace('BO_ 768 Vibration', 'BO_ 768 Shaking');
    expect(plan(p, other).conflicts).toMatchObject([{ kind: 'name', text: '0x300 on BUS is Vibration in the project and Shaking in the file.' }]);
    expect(settle(p, other, { name: 'keep' }).project).toBe(p);
    expect(settle(p, other, { name: 'rename' }).project.messages.map((m) => [m.id, m.name])).toContainEqual([message(p, 'Vibration').id, 'Shaking']);
    expect(settle(p, other, { name: 'omit' }).project).toBe(p);
  });
  it('asks before another LRU takes over as publisher', () => {
    const other = classic.replace('Vibration: 8 ENGINE_1', 'Vibration: 8 DISPLAY_1');
    expect(plan(p, other).project).toBe(p);
    expect(settle(p, other, { publisher: 'keep' }).project).toBe(p);
    const q = settle(p, other, { publisher: 'take' }).project;
    expect(publishersOf(q, message(q, 'Vibration'))).toEqual(['DISPLAY_1']);
  });
  it('asks when a new field needs the place of one that is not in the file', () => {
    const other = classic.replace('SG_ Vib_Rear : 32|32@1- (1,0) [0|0] "mm/s"', 'SG_ Phase : 40|8@1+ (1,0) [0|0] ""').replace(/SIG_VALTYPE_ 768 Vib_Rear.*\n/, '');
    expect(plan(p, other).conflicts).toMatchObject([{ kind: 'overlap' }]);
    const q = settle(p, other, { overlap: 'take' }).project;
    expect(frameOf(q, 'Vibration').layout!.fields.map((f) => f.name)).toEqual(['[Vib_Front]', 'Phase'].map((n) => (n === 'Phase' ? '[Phase]' : n)));
    expect(q.signals.some((s) => s.name === '[Vib_Rear]')).toBe(true);
  });
  it('asks about a signal of the same name elsewhere', () => {
    const text = 'BU_: ENGINE_1\nBO_ 5 Extra: 2 ENGINE_1\n SG_ Fuel_Flow : 0|16@1+ (0.5,0) [0|20000] "kg/h" LOGGER\n';
    expect(plan(p, text).conflicts).toMatchObject([{ kind: 'signal' }]);
    expect(message(settle(p, text, { signal: 'same' }).project, 'Extra').signalIds).toEqual([signal(p, '[Fuel_Flow]').id]);
    expect(settle(p, text, { signal: 'apart' }).project.signals.map((s) => s.name)).toContain('[Extra Fuel_Flow]');
  });
  it('asks about a signal whose definition is fixed', () => {
    const s = signal(p, '[N1_Speed]');
    const fixed: Project = { ...p, committed: { ...p.committed, signals: p.signals } };
    expect(plan(fixed, classic).project).toBe(fixed);
    const other = classic.replace('(0.01,0) [0|130] "%" DISPLAY_1,LOGGER', '(0.02,0) [0|140] "%" DISPLAY_1,LOGGER');
    expect(plan(fixed, other).conflicts).toMatchObject([{ kind: 'fixed', options: [{ value: 'replace' }, { value: 'keep' }, { value: 'omit' }] }]);
    const kept = settle(fixed, other, { fixed: 'keep' }).project;
    expect(kept.signals).toBe(fixed.signals);
    expect(frameOf(kept, 'Engine_Speeds').layout!.fields[0].code).toMatchObject({ scale: 0.02 });
    const replaced = settle(fixed, other, { fixed: 'replace' }).project;
    const next = replaced.signals.find((x) => x.replaces === s.id)!;
    expect(next).toMatchObject({ max: 140, unit: '%' });
    expect(message(replaced, 'Engine_Speeds').signalIds).toContain(next.id);
    expect(frameOf(replaced, 'Engine_Speeds').layout!.fields[0]).toMatchObject({ signalId: next.id, code: { scale: 0.02 } });
    expect(plan(replaced, other).project).toBe(replaced);
  });
  it('gives a replacement and the new signals beside it IDs of their own', () => {
    const fixed: Project = { ...p, committed: { ...p.committed, signals: p.signals } };
    const other = classic.replace(' SG_ N1_Speed : 0|16@1+ (0.01,0) [0|130]', ' SG_ Before : 58|2@1+ (1,0) [0|0] "" LOGGER\n SG_ N1_Speed : 0|16@1+ (0.01,0) [0|140]').replace(' SG_ Start_Count', ' SG_ After : 60|2@1+ (1,0) [0|0] "" LOGGER\n SG_ Start_Count');
    const q = settle(fixed, other, { fixed: 'replace' }).project;
    expect(q.signals).toHaveLength(p.signals.length + 3);
    expect(new Set(q.signals.map((s) => s.id)).size).toBe(q.signals.length);
  });
  it('asks before classic frames go on a CAN FD bus, and says of a format it does not know', () => {
    const text = fd.replace('"VFrameFormat" BO_ 2566844672 15', '"VFrameFormat" BO_ 2566844672 1').replace('"VFrameFormat" BO_ 2566844928 15', '"VFrameFormat" BO_ 2566844928 3');
    const got = plan(fdBus(), text);
    expect(got.conflicts).toMatchObject([{ kind: 'classic' }]);
    expect(states(got)).toMatchObject({ Position: 'conflict', Attitude: 'conflict' });
    expect(got.notes.map((n) => n.what)).toContain('Frame format');
    expect(states(settle(fdBus(), text, { classic: 'omit' }))).toMatchObject({ Position: 'out', Attitude: 'out' });
    expect(settle(fdBus(), text, { classic: 'fd' }).project.messages).toHaveLength(2);
  });
  it('leaves out what the person excludes', () => {
    const got = settle(canProject(), classic, { table: 'apart' }, { without: ['message:768', 'node:LOGGER'] });
    expect(states(got)).toMatchObject({ Vibration: 'out', LOGGER: 'out', Fuel_Data: 'new' });
    expect(got.project.devices.map((d) => d.id)).toEqual(['ENGINE_1', 'DISPLAY_1']);
  });
});

it('forgets what was decided when another file is chosen', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const p = canProject();
  const one = { ...withFile(newImport(p), 'one.dbc', bytes(classic)), answers: { 'table:pump state': 'omit' }, without: ['message:768'] };
  expect(withFile(one, 'two.dbc', bytes(fd))).toMatchObject({ file: { name: 'two.dbc' }, answers: {}, without: [], newSubsystem: 'one' });
});

describe('an exported file', () => {
  it('is read back as no change', () => {
    for (const p of [fresh().project, settle(fdBus(), fd).project]) {
      const { text } = exportDbc(p, p.buses[0], 'Working copy');
      const got = plan(p, text);
      expect(got.conflicts).toEqual([]);
      expect(got.rows.filter((r) => r.state !== 'same')).toEqual([]);
      expect(got.project).toBe(p);
    }
  });
});
