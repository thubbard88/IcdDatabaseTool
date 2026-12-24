import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FramePlace } from '../src/webview/components/frame/FramePlace';
import { countedAs, rowBits, rowsAround } from '../src/webview/lib/layout';
import { emptyLayout, valueOf } from '../src/webview/lib/protocols';
import { signalTrace } from '../src/webview/lib/signalCatalogue';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Layout, LayoutField } from '../src/webview/model/types';
import { Messages } from '../src/webview/screens/Messages';
import { Signals } from '../src/webview/screens/Signals';

const CAS = 'ICD-SIG-0611';
const byteLayout = (bytes: number): Layout => valueOf(emptyLayout(sampleProject().buses.find((b) => b.protocol === 'Ethernet')!, bytes))!;
const field = (tag: string, start: number, len: number, more: Partial<LayoutField> = {}): LayoutField => ({ tag, name: `[${tag}]`, start, len, color: '#6cb0ff', detail: '', ...more });
/** Numbers above the columns and beside the rows, as drawn. */
const numbers = (map: Element) => ({
  columns: [...map.querySelectorAll('.frame-columns > span')].map((x) => x.textContent),
  rows: [...map.querySelectorAll('.frame-row:not(:first-child) .frame-label')].map((x) => (x.querySelector('[aria-hidden]') ?? x).textContent),
});

function place(layout: Layout, of: LayoutField, busName: string) {
  const p = sampleProject();
  const bus = p.buses.find((b) => b.name === busName)!;
  const realization = p.realizations.find((r) => r.bus === busName)!;
  const { container } = render(<FramePlace bus={bus} message={p.messages[0]} realization={realization} frame={{ ...realization.frames[0], layout }} layout={layout} field={of} signalId={CAS} signalName={of.name} />);
  return container;
}

describe('numbers on the drawing of a frame', () => {
  const layout: Layout = { ...byteLayout(8), unit: 'bit', total: 64, reversed: true };
  it('names the bits of the frame in each byte, in the order drawn', () => {
    expect(rowBits(layout, 6)).toBe('55–48');
    expect(rowBits(layout, 6, false)).toBe('48–55');
    expect(rowBits({ ...layout, total: 60 }, 7)).toBe('59–56');
    expect(rowBits({ ...layout, origin: 1 }, 0)).toBe('8–1');
    expect(rowBits(byteLayout(8), 0)).toBeUndefined();
  });
  it('ties a position to them', () => {
    expect(countedAs(layout, { start: 52, len: 1 })).toBe('Bit 52 is bit 4 of byte 6');
    expect(countedAs(layout, { start: 32, len: 10 })).toBe('Bits 32–41 run from bit 0 of byte 4 to bit 1 of byte 5');
    expect(countedAs({ ...layout, origin: 1 }, { start: 0, len: 1 })).toBe('Bit 1 is bit 1 of byte 0');
  });
  it('keeps the rows at both ends of a field, and of the frame', () => {
    expect(rowsAround(byteLayout(1472), { start: 800, len: 4 })).toEqual([0, 99, 100, 101, 183]);
    expect(rowsAround(byteLayout(1472), { start: 0, len: 1472 })).toEqual([0, 1, 182, 183]);
  });
});

describe('Where it is implemented', () => {
  it('has the numbers of the Messages screen, for every place of the signal', () => {
    const p = sampleProject();
    const places = signalTrace(p, CAS)!.implementations.filter((i) => i.layout && i.field);
    expect(new Set(places.map((i) => i.bus.protocol))).toEqual(new Set(['CAN', 'ARINC 429', 'Ethernet', 'RS-422']));
    for (const i of places) {
      const signal = render(<ProjectProvider initial={p}><Signals param={CAS} /></ProjectProvider>);
      const card = [...signal.container.querySelectorAll<HTMLElement>('.sig-impl')].find((x) => x.querySelector('h3')!.textContent === i.bus.name && (x.textContent!.includes('Example layout') === !!i.realization.example))!;
      const drawn = numbers(card.querySelector('.frame-map')!);
      const marked = [...card.querySelectorAll('.frame-seg.on')].map((x) => x.getAttribute('title'));
      expect(card.querySelector('.kv dd')!.textContent).toBe(i.where);
      // The list gives the same place in the same words as Position.
      expect(card.querySelector('.frame-places strong')!.parentElement!.textContent).toContain(i.where!.split(', ').pop());
      signal.unmount();

      const messages = render(<ProjectProvider initial={p}><Messages param={i.message.id} target={{ realization: i.realization.id, frame: i.frame!.id, field: i.field!.tag }} /></ProjectProvider>);
      const map = messages.container.querySelector('.frame-map')!;
      expect(numbers(map)).toEqual(drawn);
      expect([...map.querySelectorAll('[aria-pressed="true"]')].length).toBe(marked.length);
      messages.unmount();
    }
  });

  it('numbers an ARINC 429 word from 32 down to 1', () => {
    render(<ProjectProvider initial={sampleProject()}><Signals param={CAS} /></ProjectProvider>);
    const map = document.querySelector('.frame-map.wide')!;
    expect(numbers(map).columns).toEqual(Array.from({ length: 32 }, (_, n) => String(32 - n)));
    expect(numbers(map).rows).toEqual(['Bits 32–1']);
  });

  it('follows a frame that puts bit 0 at the most significant end', () => {
    const l: Layout = { ...byteLayout(2), unit: 'bit', total: 16, byteOrder: 'big', bitNumbering: 'msb0', fields: [field('X', 4, 8, { signalId: CAS })] };
    const el = place(l, l.fields[0], 'CAN-A');
    expect(numbers(el)).toEqual({ columns: ['0', '1', '2', '3', '4', '5', '6', '7'], rows: ['0 0–7', '1 8–15'] });
    expect(el.textContent).toContain('Bits 4–11 run from bit 4 of byte 0 to bit 3 of byte 1. Big-endian, bit 0 is the highest bit of byte 0.');
  });

  it('cuts a long frame down to the rows around the field, says so, and shows the rest when asked', () => {
    const l: Layout = { ...byteLayout(1472), fields: [field('X', 800, 4, { signalId: CAS })] };
    const el = place(l, l.fields[0], 'ETH-AV1');
    expect(numbers(el).rows).toEqual(['Bytes 0–7', 'Bytes 792–799', 'Bytes 800–807', 'Bytes 808–815', 'Bytes 1464–1471']);
    expect(el.textContent).toContain('98 rows not shown');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 184 rows' }));
    expect(numbers(el).rows).toHaveLength(184);
    expect(el.textContent).not.toContain('not shown');
  });

  it('says which field a short name in the drawing stands for', () => {
    const { container } = render(<ProjectProvider initial={sampleProject()}><Signals param={CAS} /></ProjectProvider>);
    const listed = [...container.querySelector('.frame-places')!.children].map((x) => x.textContent);
    expect(listed).toContain('[Air Data Valid] (VLD), bit 52');
    expect(listed).toContain('[Mach], bits 32–41');
  });

  it('gives a screen reader every field and spare run as text', () => {
    const l: Layout = { ...byteLayout(8), fields: [field('A', 0, 2), field('X', 2, 4, { signalId: CAS })] };
    place(l, l.fields[1], 'ETH-AV1');
    expect(screen.getByRole('img', { name: /\[X\] marked/ })).toBeTruthy();
    expect(within(screen.getByRole('list')).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['[A], bytes 0–1', '[X], bytes 2–5, marked in the drawing', 'Spare, bytes 6–7']);
  });
});
