import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { contactIds, duplicateNames, idRange, importPinsCsv, lostPins, place, setPinField, totalContacts } from '../src/webview/lib/connectorFace';
import { BUILT_IN_TYPES, connectorLibrary, EMPTY_TYPE_FORM, findType, validateType } from '../src/webview/lib/connectorTypes';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Connector } from '../src/webview/model/types';
import { Connectors } from '../src/webview/screens/Connectors';

afterEach(cleanup);

const lib = [...BUILT_IN_TYPES];
const type = (id: string) => {
  const t = findType(lib, id);
  if (!t) throw new Error('no type ' + id);
  return t;
};

describe('connector library', () => {
  it('has the D-sub and D38999 types with unique IDs', () => {
    expect(lib.filter((t) => t.family === 'D-sub')).toHaveLength(10);
    expect(lib.filter((t) => t.family === 'D38999')).toHaveLength(10);
    expect(new Set(lib.map((t) => t.id)).size).toBe(lib.length);
    expect(totalContacts(type('DE-9'))).toBe(9);
    expect(totalContacts(type('DD-78'))).toBe(78);
    expect(totalContacts(type('17-35'))).toBe(55);
  });

  it('merges the project custom types after the built-ins', () => {
    const p = sampleProject();
    expect(connectorLibrary(p)).toHaveLength(lib.length);
    const custom = { ...type('DE-9'), id: 'X', label: 'X', family: 'Custom' as const };
    expect(connectorLibrary({ connectorTypes: [custom] }).at(-1)).toBe(custom);
  });

  it('covers every type used by the sample connectors', () => {
    for (const c of sampleProject().connectors) expect(findType(lib, c.type)).toBeDefined();
  });
});

describe('contact labels', () => {
  it('numbers from 1', () => {
    expect(contactIds(type('DE-9'))).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(idRange(type('DB-25'))).toBe('1 to 25');
  });

  it('letters skip I, O and Q, then use lower case and doubles', () => {
    const ids = contactIds({ rows: [70], labels: 'letters' });
    expect(ids).toHaveLength(70);
    expect(ids).not.toContain('I');
    expect(ids).not.toContain('O');
    expect(ids).not.toContain('Q');
    expect(ids.slice(0, 9).join('')).toBe('ABCDEFGHJ');
    expect(ids[23]).toBe('a');
    expect(ids.at(-1)).toBe('ZZ');
    expect(new Set(ids).size).toBe(70);
    expect(idRange(type('9-98'))).toBe('A to C');
  });

  it('own list is used as given', () => {
    expect(contactIds({ rows: [2, 2], labels: 'list', list: ['A1', 'A2', 'B1', 'B2'] })).toEqual(['A1', 'A2', 'B1', 'B2']);
  });
});

describe('place', () => {
  it('gives one point per contact for every built-in type', () => {
    for (const t of lib) {
      const g = place(t);
      expect(g.pts).toHaveLength(totalContacts(t));
      expect(g.size).toBeGreaterThan(0);
      expect(g.shell.startsWith('M')).toBe(true);
      for (const [x, y] of g.pts) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(g.w);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(g.h);
      }
    }
  });

  it('D-shell rows run top down, longest first', () => {
    const g = place(type('DE-9'));
    expect(g.w).toBe(540);
    const row1 = g.pts.slice(0, 5);
    const row2 = g.pts.slice(5);
    expect(new Set(row1.map((p) => p[1])).size).toBe(1);
    expect(row2[0][1]).toBeGreaterThan(row1[0][1]);
    // pin 1 is on the left of the pin face, pin 6 between pins 1 and 2
    expect(row1[0][0]).toBeLessThan(row1[4][0]);
    expect(row2[0][0]).toBeGreaterThan(row1[0][0]);
    expect(row2[0][0]).toBeLessThan(row1[1][0]);
  });

  it('staggers a row as long as the one above', () => {
    const g = place(type('DE-15'));
    expect(g.pts[5][0] - g.pts[0][0]).toBeCloseTo((g.pts[1][0] - g.pts[0][0]) / 2);
  });

  it('D-shell narrows at the bottom; rectangular does not', () => {
    expect(place({ shape: 'D', rows: [5, 4] }).shell).not.toBe(place({ shape: 'rect', rows: [5, 4] }).shell);
  });

  it('circular puts a last single contact at the centre', () => {
    const g = place(type('9-35'));
    expect(g.w).toBe(320);
    expect(g.h).toBe(320);
    expect(g.pts[5][0]).toBeCloseTo(160);
    expect(g.pts[5][1]).toBeCloseTo(160);
    // first ring starts near the top
    expect(g.pts[0][1]).toBeLessThan(160);
  });

  it('socket face is the mirror image of the pin face', () => {
    for (const id of ['DE-9', 'DD-50', '13-35']) {
      const pinFace = place(type(id));
      const socket = place(type(id), true);
      expect(socket.shell).toBe(pinFace.shell);
      socket.pts.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(pinFace.w - pinFace.pts[i][0]);
        expect(y).toBeCloseTo(pinFace.pts[i][1]);
      });
    }
    const s = place(type('DE-9'), true);
    expect(s.pts[0][0]).toBeGreaterThan(s.pts[4][0]);
  });
});

describe('pin data', () => {
  const conn = (): Connector => structuredClone(sampleProject().connectors[0]);

  it('sets a field and drops a pin left empty', () => {
    const c = conn();
    const added = setPinField(c.pins, '9', 0, 'SPARE_9');
    expect(added['9']).toEqual(['SPARE_9', '', '', '', '']);
    expect(c.pins['9']).toBeUndefined();
    expect(setPinField(added, '9', 0, '')['9']).toBeUndefined();
  });

  it('finds lost pins and duplicate names on existing contacts', () => {
    const c = conn();
    c.pins['2'] = ['CAN1_H', ...c.pins['2'].slice(1)] as Connector['pins'][string];
    c.pins['12'] = ['X', '', '', '', ''];
    const ids = contactIds(type('DE-9'));
    expect(lostPins(c, ids)).toEqual(['12']);
    expect(duplicateNames(c, ids)).toEqual(['CAN1_H']);
  });

  it('imports CSV with a header, quotes and unknown pins', () => {
    const csv = 'Pin,Signal,Interface,Direction,Wire,Goes to\r\n4,"TX, A",RS422-M1,Out,"24 AWG ""shielded""",DCU J2-1\n\n99,NOPE\n5,GND';
    const r = importPinsCsv(csv, contactIds(type('DE-9')), conn().pins);
    expect(r.done).toBe(2);
    expect(r.skipped).toBe(1);
    expect(r.pins['4']).toEqual(['TX, A', 'RS422-M1', 'Out', '24 AWG "shielded"', 'DCU J2-1']);
    expect(r.pins['5']).toEqual(['GND', '', '', '', '']);
    expect(r.pins['1'][0]).toBe('CAN1_H');
  });
});

describe('validateType', () => {
  const form = (over: Partial<typeof EMPTY_TYPE_FORM>) => ({ ...EMPTY_TYPE_FORM, ...over });
  const err = (over: Partial<typeof EMPTY_TYPE_FORM>) => {
    const r = validateType(form(over), lib);
    return r.ok ? '' : r.error;
  };

  it('accepts a good type', () => {
    const r = validateType(form({ name: ' Micro-D 15 ', standard: 'MIL-DTL-83513', rows: '8, 7' }), lib);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.type).toMatchObject({ id: 'Micro-D 15', family: 'Custom', standard: 'MIL-DTL-83513', rows: [8, 7], labels: 'numbers' });
  });

  it('defaults the standard to Not set', () => {
    const r = validateType(form({ name: 'A', rows: '3' }), lib);
    expect(r.ok && r.type.standard).toBe('Not set');
  });

  it('rejects bad input with a message', () => {
    expect(err({ rows: '5' })).toMatch(/name/);
    expect(err({ name: 'de-9', rows: '5' })).toMatch(/already exists/);
    expect(err({ name: 'A', rows: '' })).toMatch(/1 to 40/);
    expect(err({ name: 'A', rows: '5, x' })).toMatch(/1 to 40/);
    expect(err({ name: 'A', rows: '41' })).toMatch(/1 to 40/);
    expect(err({ name: 'A', rows: '0' })).toMatch(/1 to 40/);
    expect(err({ name: 'A', rows: '40, 40, 40, 9' })).toBe('That is 129 contacts. The most allowed is 128.');
    expect(err({ name: 'A', rows: '40, 31', labels: 'letters' })).toMatch(/Letters run out after 70/);
    expect(err({ name: 'A', rows: '2, 1', labels: 'list', list: 'A, B' })).toBe('The list has 2 labels for 3 contacts.');
    expect(err({ name: 'A', rows: '2', labels: 'list', list: 'A, A' })).toBe('Each label can be used only once.');
  });

  it('keeps an own list', () => {
    const r = validateType(form({ name: 'A', rows: '2, 2', labels: 'list', list: 'A1, A2, B1,B2' }), lib);
    expect(r.ok && r.type.list).toEqual(['A1', 'A2', 'B1', 'B2']);
  });
});

describe('Connectors screen', () => {
  const view = (param?: string) => render(createElement(ProjectProvider, null, createElement(Connectors, { param })));

  it('selects the device from param and edits a pin through the store', () => {
    view('FCC-A');
    expect(screen.getByRole('heading', { name: 'Connectors on FCC-A' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Pin \d, / })).toHaveLength(9);
    expect(screen.getByText('5 of 9 pins used')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pin 4, spare' }));
    fireEvent.change(screen.getByLabelText('Signal name'), { target: { value: 'RS_TX' } });
    expect(screen.getByRole('button', { name: 'Pin 4, RS_TX' })).toBeTruthy();
    expect(screen.getByText('6 of 9 pins used')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear pin' }));
    expect(screen.getByRole('button', { name: 'Pin 4, spare' })).toBeTruthy();
  });

  it('shows ports with no pins and adds a connector and a custom type', () => {
    view('DCU');
    expect(screen.getByText('No connectors defined for this device yet.')).toBeTruthy();
    expect(screen.getByText('CAN-A, ETH-AV1, RS422-M1, ANA-SPL')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add connector' }));
    expect(screen.getByText('J1 added as a DE-9. Choose its type below.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Micro-D 15' } });
    fireEvent.change(screen.getByLabelText('Contacts per row, top down'), { target: { value: '8, 7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add type' }));
    expect(screen.getByText('Micro-D 15 added, 15 contacts. It is now in the Type list.')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Micro-D 15, 15 contacts' })).toBeTruthy();
  });
});
