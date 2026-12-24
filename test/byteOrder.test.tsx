import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { App } from '../src/webview/App';
import { applyAssignment, proposeAssignment } from '../src/webview/lib/autoAssign';
import { runChecks } from '../src/webview/lib/checks';
import { BUILTIN_TEMPLATES } from '../src/webview/lib/codeTemplates';
import { generateHeader } from '../src/webview/lib/codegen';
import { conventionText, encodingOf } from '../src/webview/lib/fieldDetails';
import { renderTemplate } from '../src/webview/lib/jinja';
import { signalRequirements } from '../src/webview/lib/requirements';
import { sampleProject } from '../src/webview/model/sample';
import type { Layout, LayoutField, Project } from '../src/webview/model/types';

const ALT = 'ICD-SIG-0612';
const MACH = 'ICD-SIG-0613';
const SOURCE = 'ICD-SIG-0616';
const ALERTS = 'ICD-MSG-0170';

/** Crew_Alerts with an altitude, a Mach and an enumeration, from EICAS to DCU, on one bus only. */
function assigned(bus: string): Project {
  const p = sampleProject();
  p.messages.find((m) => m.id === ALERTS)!.signalIds = [ALT, MACH, SOURCE];
  p.roles[ALERTS] = { EICAS: 'P', DCU: 'S' };
  for (const d of p.devices.filter((x) => x.id === 'EICAS' || x.id === 'DCU')) d.ports = [{ name: 'P1', bus }];
  p.realizations = [];
  const proposal = proposeAssignment(p, ALERTS);
  expect(proposal.realizations.map((r) => r.realization.bus)).toEqual([bus]);
  return applyAssignment(p, proposal);
}
const realization = (p: Project) => p.realizations.find((r) => r.messageId === ALERTS)!;
const frame = (p: Project) => realization(p).frames[0];
const layoutOf = (p: Project) => frame(p).layout!;
const position = (p: Project, signal: string) => {
  const own = signalRequirements(p, signal).filter((r) => / shall place /.test(r.text));
  expect(own).toHaveLength(1);
  return own[0];
};
const header = (p: Project) => {
  const r = realization(p);
  r.frames.forEach((f, i) => (f.address ??= `0x12${i}`));
  return renderTemplate(BUILTIN_TEMPLATES[0].text, { ...generateHeader(p, r.bus, 'c', 'values').context });
};
const line = (text: string, name: string) => text.split('\n').find((l) => l.includes(` ${name};`) && l.includes('/*'))!;
const open = (p: Project) => runChecks(p).unassessed.filter((u) => /byte order|bit 0|bits are numbered/i.test(u.text) && u.item.startsWith(realization(p).id));

const field = (over: Partial<LayoutField>): LayoutField => ({ tag: 'ALT', name: '[Baro Altitude]', start: 0, len: 16, color: '', detail: '', signalId: ALT, code: { name: 'baro_altitude', value: 'float', raw: 'u16', offset: -2000 }, ...over });
/** The Crew_Alerts frame with a layout written by hand. */
function byHand(layout: Partial<Layout>, fields: LayoutField[], bus = 'RS422-M1'): Project {
  const p = assigned(bus);
  const f = frame(p);
  f.layout = { unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, colLeft: '', colRight: '', tickNote: '', ...layout, fields };
  Object.assign(f, { signalIds: [ALT], payloadBytes: 8, code: { bytes: 8 } });
  return p;
}

describe('auto-assign records the byte order', () => {
  it('Ethernet: network order, in the layout, the requirement and the header', () => {
    const p = assigned('ETH-AV1');
    expect(layoutOf(p)).toMatchObject({ unit: 'byte', byteOrder: 'big' });
    expect(position(p, ALT).text).toMatch(/of the Crew_Alerts frame \(.+\), most significant byte first \(big-endian\), occupying 32 bits\.$/);
    expect(line(header(p), 'baro_altitude')).toContain('big-endian');
    expect(realization(p).note).toMatch(/big-endian/);
    expect(open(p)).toEqual([]);
  });

  it('the case in the issue', () => {
    const p = sampleProject();
    p.messages.find((m) => m.id === ALERTS)!.signalIds = [ALT, SOURCE];
    p.roles[ALERTS] = { EICAS: 'P', DCU: 'S' };
    const q = applyAssignment(p, proposeAssignment(p, ALERTS, { replace: true }));
    expect(signalRequirements(q, ALT).find((r) => r.id === 'LLR-0612-ETH-AV1-020')!.text)
      .toMatch(/^EICAS shall place \[Baro Altitude\] in \S+ \S+ of the Crew_Alerts frame \(ICD-PHY-0307\), most significant byte first \(big-endian\), occupying 32 bits\.$/);
  });

  it('CAN: Intel order as data, so the note can go and nothing changes', () => {
    const p = assigned('CAN-A');
    expect(layoutOf(p)).toMatchObject({ unit: 'bit', byteOrder: 'little', bitNumbering: 'lsb0' });
    const all = () => [signalRequirements(p, ALT), signalRequirements(p, MACH), header(p), runChecks(p), conventionText(p.buses[0], layoutOf(p))];
    const before = JSON.stringify(all());
    expect(before).toContain('least significant byte first (little-endian)');
    delete realization(p).note;
    expect(JSON.stringify(all())).toBe(before);
    expect(open(p)).toEqual([]);
  });

  it('RS-422: a stated choice, with the bit numbering where a field shares a byte', () => {
    const p = assigned('RS422-M1');
    expect(layoutOf(p)).toMatchObject({ byteOrder: 'little', bitNumbering: 'lsb0' });
    expect(realization(p).note).toMatch(/RS-422 sets no byte order.*little-endian/);
    // Altitude fills two bytes. Mach is 10 bits, so its place also depends on how bits are numbered.
    expect(position(p, ALT).text).toContain(', least significant byte first (little-endian), occupying');
    expect(position(p, MACH).text).toContain(', least significant byte first (little-endian) with bit 0 the least significant bit of the first byte, occupying 10 bits.');
    expect(line(header(p), 'mach')).toContain('little-endian, bit 0 lowest in first byte');
  });

  it('a field inside one byte states none', () => {
    for (const bus of ['ETH-AV1', 'CAN-A', 'RS422-M1']) {
      const p = assigned(bus);
      expect(position(p, SOURCE).text).not.toMatch(/endian|TBD/);
      expect(line(header(p), 'source_select')).not.toMatch(/endian|byte order/);
    }
  });

  it('an ARINC 429 word has none, and is not asked for one', () => {
    const p = assigned('A429-TX3');
    for (const f of realization(p).frames) expect(f.layout).not.toHaveProperty('byteOrder');
    expect(position(p, ALT).text).not.toMatch(/endian|byte order/);
    expect(header(p)).not.toMatch(/endian|byte order/);
    expect(open(p)).toEqual([]);
    const l = layoutOf(p);
    const alt = l.fields.find((f) => f.signalId === ALT)!;
    expect(encodingOf(l, { kind: 'signal', key: '', start: alt.start, len: alt.len, field: alt } as never, undefined, p.buses.find((b) => b.name === 'A429-TX3')).order).toBeUndefined();
  });
});

describe('a layout with no byte order', () => {
  it('is not assessed, and nothing states an order for it', () => {
    const p = byHand({}, [field({})]);
    expect(open(p)).toEqual([expect.objectContaining({ where: 'messages', param: ALERTS, text: expect.stringMatching(/No byte order is recorded for \[Baro Altitude\]/) })]);
    expect(position(p, ALT)).toMatchObject({ tbd: true });
    expect(position(p, ALT).text).toContain(', in byte order [TBD], occupying 16 bits.');
    expect(line(header(p), 'baro_altitude')).toContain('byte order not recorded');
    expect(conventionText(undefined, layoutOf(p))).toBe('Bits counted from 0. Byte order: Unknown');
  });
  it('is fine when every field is inside one byte, and flagged when a short field crosses into the next', () => {
    expect(open(byHand({}, [field({ start: 8, len: 8 })]))).toEqual([]);
    expect(open(byHand({}, [field({ start: 6, len: 4 })]))).toHaveLength(1);
  });
  it('counts protocol fields, and the bits an entry reads rather than the field it is in', () => {
    const crc = field({ tag: 'CRC', name: 'CRC-16', start: 1, len: 2, signalId: undefined, code: undefined });
    expect(open(byHand({ unit: 'byte', total: 8 }, [crc]))[0].text).toContain('CRC-16');
    const packed = field({ start: 0, len: 2, code: [{ name: 'a', value: 'u8', raw: 'u8', startBit: 0, bitLength: 3 }, { name: 'b', value: 'u8', raw: 'u8', startBit: 8, bitLength: 8 }] });
    expect(open(byHand({ unit: 'byte', total: 8 }, [packed]))).toEqual([]);
  });
  it('an example layout is not asked for one', () => {
    const p = byHand({}, [field({})]);
    realization(p).example = true;
    expect(open(p)).toEqual([]);
  });
  it('a folder from before loads unchanged and is flagged', () => {
    const p = sampleProject();
    const loaded = named(fromFiles(toFiles(p)));
    expect(loaded).toEqual(p);
    const found = runChecks(loaded).unassessed.filter((u) => /byte order/.test(u.text));
    expect(found).toEqual([expect.objectContaining({ item: 'ICD-PHY-0301 on CAN-A', text: expect.stringContaining('[Calibrated Airspeed], [Baro Altitude], [Mach] and [Static Air Temp]') })]);
  });
});

describe('bit numbering', () => {
  it('is asked for only where a field does not fill whole bytes', () => {
    expect(open(byHand({ byteOrder: 'big' }, [field({})]))).toEqual([]);
    const p = byHand({ byteOrder: 'big' }, [field({ start: 4, len: 10 })]);
    expect(open(p)[0].text).toMatch(/How bits are numbered in a byte is not recorded for \[Baro Altitude\]/);
    expect(position(p, ALT)).toMatchObject({ tbd: true });
  });
  it('states Motorola order in full', () => {
    const p = byHand({ byteOrder: 'big', bitNumbering: 'msb0' }, [field({ start: 4, len: 10 })]);
    expect(open(p)).toEqual([]);
    expect(position(p, ALT).text).toContain('most significant byte first (big-endian) with bit 0 the most significant bit of the first byte');
    expect(conventionText(undefined, layoutOf(p))).toBe('Big-endian, bit 0 is the highest bit of byte 0');
  });
  it('uses the number the layout gives its first bit', () => {
    const p = byHand({ byteOrder: 'little', bitNumbering: 'lsb0', origin: 1 }, [field({ start: 4, len: 10 })]);
    expect(position(p, ALT).text).toContain('with bit 1 the least significant bit');
  });
  it('that runs against the byte order leaves the place unsettled', () => {
    const p = byHand({ byteOrder: 'big', bitNumbering: 'lsb0' }, [field({ start: 4, len: 10 })]);
    expect(open(p)[0].text).toMatch(/does not agree/);
    expect(position(p, ALT)).toMatchObject({ tbd: true });
    expect(line(header(p), 'baro_altitude')).toContain('byte order not settled');
  });
  it('survives a save and a reload, and refuses another word', () => {
    const p = byHand({ byteOrder: 'big', bitNumbering: 'msb0' }, [field({})]);
    const files = toFiles(p);
    expect(named(fromFiles(files))).toEqual(p);
    const bad = files['realizations.json'].replace('"msb0"', '"motorola"');
    expect(bad).not.toBe(files['realizations.json']);
    expect(() => fromFiles({ ...files, 'realizations.json': bad })).toThrow(/bitNumbering/);
  });
});

describe('field inspector', () => {
  beforeEach(() => { window.location.hash = ''; });
  it('says the byte order of a wide field is unknown, and leaves it out for a narrow one', () => {
    const inspect = (tag: string) => {
      window.location.hash = `#/messages/ICD-MSG-0142?realization=ICD-PHY-0301&frame=ICD-PHY-0301-F1&field=${tag}`;
      const { unmount } = render(<App />);
      const text = within(screen.getByRole('region', { name: 'Field inspector' })).getByText('Position').closest('dl')!.textContent;
      unmount();
      return text;
    };
    expect(inspect('CAS')).toContain('Byte orderUnknown');
    expect(inspect('VLD')).not.toContain('Byte order');
  });
});
