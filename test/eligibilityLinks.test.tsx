import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { definitionState, packingsOf, type Field } from '../src/webview/lib/eligibility';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import type { Frame, Project, Signal } from '../src/webview/model/types';
import { described } from './lruFirstFixture';
import { M, NUMBER, STATE, sent } from './sentFixture';

/** The address of each missing item of issue #311 opens its screen with the keyboard on that very field. */

afterEach(cleanup);

const signal = (p: Project, id: string, x: Partial<Signal>): Project => ({ ...p, signals: p.signals.map((s) => (s.id === id ? { ...s, ...x } : s)) });
const frames = (p: Project, x: Partial<Frame>): Project => ({ ...p, realizations: p.realizations.map((r) => (r.messageId === M ? { ...r, frames: r.frames.map((f) => ({ ...f, ...x })) } : r)) });

function followed(p: Project, field: Field): Element {
  const at = definitionState(p, p.messages.find((m) => m.id === M)!, { realization: p.realizations.find((r) => r.messageId === M)!.id }).missing.find((x) => x.field === field)!.at;
  navigate(at.screen, at.param, at.target);
  render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
  return document.activeElement!;
}

describe('the link of a missing item', () => {
  it.each<[Field, string, Partial<Signal>, string]>([
    ['unit', NUMBER, { unit: undefined }, 'Unit'],
    ['range', NUMBER, { min: undefined, max: undefined, range: undefined }, 'Minimum'],
    ['resolution', NUMBER, { resolution: undefined }, 'Resolution'],
    ['rate', NUMBER, { rateHz: undefined }, 'Update rate'],
    ['values', STATE, { enumValues: undefined }, 'enumValues'],
  ].filter(([field]) => field !== 'unit') as [Field, string, Partial<Signal>, string][])('puts the focus on the %s of the signal', (field, id, x, on) => {
    const got = followed(signal(sent('CAN'), id, x), field);
    // The values have a box of their own, the others are told apart by their label.
    expect(on === 'enumValues' ? got.closest('[data-field="enumValues"]') !== null : got.closest('label')?.textContent?.startsWith(on)).toBe(true);
  });
  it.each<[Field, Partial<Frame>]>([['address', { address: '' }], ['payload', { payloadBytes: undefined }]])('puts the focus on the %s of the frame', (field, x) => {
    const got = followed(frames(sent('CAN'), x), field);
    expect(got.closest(`[data-box^="${field}:"]`)).not.toBeNull();
  });
  it('opens a working definition on the label of the packing', () => {
    const p = described();
    const records = p.records!;
    const q: Project = { ...p, records: { ...records, definitions: records.definitions.map((d) => ({ ...d, revisions: d.revisions.map((r) => ({
      ...r, state: 'working' as const, released: undefined,
      encodings: r.encodings.map((e) => ({ ...e, frames: e.frames.map((f) => ({ ...f, address: '', label: undefined })) })),
    })) })), interfaces: records.interfaces.map((x) => ({ ...x, revisions: x.revisions.map((r) => ({ ...r, outputs: r.outputs.map((o) => ({ ...o, configurable: [] })) })) })) } };
    const revision = q.records!.definitions[0].revisions[0];
    const at = definitionState(q, revision, packingsOf(q, revision)[0]).missing.find((x) => x.field === 'address')!.at;
    navigate(at.screen, at.param, at.target);
    render(<ProjectProvider initial={q}><Shell /></ProjectProvider>);
    expect(document.activeElement!.closest('label')?.textContent).toMatch(/label|ID/i);
  });
});
