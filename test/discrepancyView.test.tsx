import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Frame, Project } from '../src/webview/model/types';
import { aircraft, HEIGHT } from './expectedFixture';

/* One path from a sender to a need, field by field (issue #374). */

const show = (p: Project, ...to: Parameters<typeof navigate>) => { act(() => navigate(...to)); return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const word = (rate: number, scale: number, ssm: string): Frame => ({
  id: 'W', label: '206', address: '0206', rateHz: rate,
  layout: { unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: '', colRight: '', tickNote: '', fields: [
    { tag: 'SDI', name: 'SDI', start: 8, len: 2, color: '', detail: 'bits 9–10 · 01 = unit 1' },
    { tag: 'VAL', name: 'Height', start: 12, len: 16, color: '', detail: '', signalId: HEIGHT.id, code: { name: 'h', value: 'float', raw: 'u16', scale } },
    { tag: 'SSM', name: 'SSM', start: 29, len: 2, color: '', detail: `bits 30–31 · ${ssm}` },
  ] },
});
const can = (address: string): Frame => ({
  id: 'F', address, rateHz: 20, payloadBytes: 8,
  layout: { unit: 'bit', total: 64, perRow: 8, major: 8, reversed: true, origin: 0, byteOrder: 'little', bitNumbering: 'lsb0', colLeft: '', colRight: '', tickNote: '', fields: [{ tag: 'V', name: 'Height', start: 0, len: 16, color: '', detail: '', signalId: HEIGHT.id, code: { name: 'h', value: 'float', raw: 'u16', scale: 0.5 } }] },
});
const [SENT, WANTED] = [word(50, 0.125, '11 = normal operation'), word(25, 0.25, '11 = see note 4')];
const one = () => aircraft({ sent: { frames: { 'ARINC 429': [SENT] } }, accepts: [{ name: 'Wanted', frames: { 'ARINC 429': [WANTED] } }] }).project;
const table = () => screen.getAllByRole('table', { name: /sent and expected$/ })[0];
const rows = () => within(table()).getAllByRole('row').slice(1).map((r) => [...r.children].map((c) => c.textContent));
const OPEN = [
  ['SSM 11', 'normal operation', 'see note 4', 'Unassessed“see note 4” is not a known meaning in a BNR word.'],
  ['[Height] · Scale', '0.125 ft per count', '0.25 ft per count', 'Mismatch'],
];

describe('what is sent beside what is expected', () => {
  it('shows the path, and each field with units and a verdict in words, of which the matches are hidden and counted', () => {
    show(one(), 'devices', 'READER', { show: 'receives' });
    expect(document.body.textContent).toContain('SENDER at A1 sends label 206 on A429-X to Need of READER at A1.');
    expect(rows()).toEqual(OPEN);
    const only = screen.getAllByRole('checkbox', { name: /^Show differences only/ })[0];
    expect(only).toHaveProperty('checked', true);
    expect(only.closest('.wire')!.textContent).toContain('5 matches hidden');
    fireEvent.click(only);
    expect(rows()).toEqual([
      ['Label (octal)', '206', '206', 'Match'], ['SDI', '01', '01', 'Match'], OPEN[0], ['Rate', '50 Hz', 'at least 25 Hz', 'Compatible'],
      ['[Height] · Bits', 'bits 13–28', 'bits 13–28', 'Match'], ['[Height] · Raw value', 'unsigned', 'unsigned', 'Match'], OPEN[1],
    ]);
    expect(only.closest('.wire')!.textContent).not.toContain('hidden');
    fireEvent.click(only);
    expect(rows()).toEqual(OPEN);
  });
  it('is the same in Checks', () => {
    const p = one();
    const f = runChecks(p).findings.find((x) => x.wire)!;
    show(p, 'checks', undefined, { finding: f.id });
    expect(rows()).toEqual(OPEN);
  });
  it('is of one path at a time in Checks, the one that differs first, and each can be chosen', () => {
    const { project: p } = aircraft({
      sent: { frames: { 'ARINC 429': [SENT], CAN: [can('0x320')] } }, accepts: [{ name: 'Wanted', frames: { 'ARINC 429': [SENT], CAN: [can('0x321')] } }],
    });
    show(p, 'checks', undefined, { finding: runChecks(p).findings.find((x) => x.wire)!.id });
    expect(rows()).toEqual([['ID', '0x320', '0x321', 'Mismatch']]);
    const path = screen.getByRole('combobox', { name: /^Path:/ });
    expect(within(path).getAllByRole('option').map((x) => x.textContent)).toEqual(['CAN-X', 'A429-X, nothing differs']);
    fireEvent.change(path, { target: { value: '1' } });
    expect(screen.queryByRole('table', { name: /sent and expected$/ })).toBeNull();
    expect(document.body.textContent).toContain('SENDER at A1 sends label 206 on A429-X to Need of READER at A1.');
    expect(document.body.textContent).toContain('7 matches hidden');
  });
});
