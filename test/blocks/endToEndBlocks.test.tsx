// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { softwareEnd } from '../../src/core/endToEndBlocks';
import { choicesOf } from '../../src/core/endToEndPath';
import type { Project, SoftwareBlock } from '../../src/core/model/types';
import { publishersOf, subscribersOf } from '../../src/core/routing';
import { PathBoxes } from '../../src/webview/components/endToEnd/PathBoxes';
import { sampleProject } from '../../src/webview/model/sample';

/* Issue #452: End to end goes on into the software. */

afterEach(cleanup);

const base = sampleProject();
const signal = base.signals.find((s) => base.messages.some((m) => m.signalIds.includes(s.id) && subscribersOf(base, m).length && publishersOf(base, m).length))!;
const message = base.messages.find((m) => m.signalIds.includes(signal.id) && subscribersOf(base, m).length && publishersOf(base, m).length)!;
const device = (name: string) => base.devices.find((d) => d.id === name)!;
const [sender, receiver] = [device(publishersOf(base, message)[0]), device(subscribersOf(base, message)[0])];
const uid = (d: typeof sender) => d.uid ?? d.id;

/** A program at each end: `make.value` comes from the block `source`, and `use.value` is read by `sink`. */
function program(rate = 50): Project {
  const root = (n: number, name: string, lru: typeof sender, direction: 'in' | 'out'): SoftwareBlock => ({
    id: `ICD-BLK-30000${n}`, name, kind: 'parent', rateHz: rate, lrus: [uid(lru)],
    ports: [{ id: `ICD-BLK-30000${n}-P300001`, name: 'value', place: 1, direction, ...(direction === 'out' ? { from: 'ICD-BLK-300003-P300001' } : {}), icd: [{ id: `ICD-BLK-30000${n}-P300001-B300001`, signal: signal.id }] }],
  });
  return {
    ...base,
    blocks: [
      root(1, 'make', sender, 'out'), root(2, 'use', receiver, 'in'),
      { id: 'ICD-BLK-300003', name: 'source', kind: 'code', parent: 'ICD-BLK-300001', ports: [{ id: 'ICD-BLK-300003-P300001', name: 'value', place: 1, direction: 'out' }] },
      { id: 'ICD-BLK-300004', name: 'sink', kind: 'code', parent: 'ICD-BLK-300002', ports: [{ id: 'ICD-BLK-300004-P300001', name: 'value', place: 1, direction: 'in', from: 'ICD-BLK-300002-P300001' }] },
    ],
  };
}
const choice = (p: Project) => choicesOf(p, receiver.id, signal.id).find((c) => c.receiver === receiver.id)!;
const headings = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('the software at each end', () => {
  it('names the block that makes the value, and those that read it', () => {
    const p = program();
    expect(softwareEnd(p, sender.id, 'sender', signal.id, message.id)).toEqual({ ports: ['make.value'], at: 'ICD-BLK-300001-P300001', blocks: [{ path: 'make.source', rateHz: 50 }] });
    expect(softwareEnd(p, receiver.id, 'receiver', signal.id, message.id)).toEqual({ ports: ['use.value'], at: 'ICD-BLK-300002-P300001', blocks: [{ path: 'use.sink', rateHz: 50 }], delayMs: 20 });
    render(<PathBoxes project={p} choice={choice(p)} />);
    expect([headings()[0], headings().at(-1), headings().length]).toEqual(['Block that makes it', 'Blocks that read it', 7]);
    expect(screen.getByText('use.sink: 50 Hz')).toBeTruthy();
    expect(screen.getByText('Delay inside the software: at most 20 ms')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Open in Blocks/ }).length).toBe(2);
  });

  it('says unassessed, never a number, where a rate is not known', () => {
    const p = program(0);
    expect(softwareEnd(p, receiver.id, 'receiver', signal.id, message.id)?.delayMs).toBe('unassessed');
    expect(softwareEnd(p, sender.id, 'sender', signal.id, message.id)?.unassessed).toBe(true);
    render(<PathBoxes project={p} choice={choice(p)} />);
    expect(screen.getAllByText('Delay inside the software: unassessed')).toHaveLength(2);
    expect(screen.queryByText(/at most/)).toBeNull();
  });

  it('says that no port is bound, and shows nothing for an LRU without blocks', () => {
    const p = program();
    const other = base.signals.find((s) => s.id !== signal.id)!;
    expect(softwareEnd(p, receiver.id, 'receiver', other.id, message.id)).toMatchObject({ ports: [], blocks: [] });
    expect(softwareEnd(base, receiver.id, 'receiver', signal.id, message.id)).toBeUndefined();
    render(<PathBoxes project={base} choice={choice(base)} />);
    expect(headings()).toHaveLength(5);
  });
});
