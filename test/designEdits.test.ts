import { describe, expect, it, vi } from 'vitest';
import { named } from '../src/core/stored/names';
import {
  addDefinition, connect, editDefinition, editEncoding, editTransmission, forReading, publish, removeMessage, replaceTransmission, setFrame, stopTransmitting, subscribe, transmit, unsubscribe, unsubscribeAll,
} from '../src/core/designEdits';
import { sampleProject } from '../src/webview/model/sample';
import type { Message, Project, Realization } from '../src/core/model/types';
import { answer, EDITS, made, start } from './editAnswers';
import before from './editAnswers.json';
import { fromFiles, toFiles } from './present';

/* Step 3 of docs/design/redundancy.md: one set of functions changes messages, roles and what a message is sent on. */

// The answers are from before new records got random numbers. With the numbers of then, one above the highest, they still
// have to be the same to the letter: so a new number is all that may differ, and nothing has to be recorded again.
vi.mock('../src/core/newNumbers', async (original) => {
  const source = (prefix: string, taken: ReadonlySet<string>) => {
    let top = 0;
    for (const id of taken) if (id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length))) top = Math.max(top, Number(id.slice(prefix.length)));
    return () => prefix + String(++top).padStart(4, '0');
  };
  const NUMBERS = { source, take: (prefix: string, taken: ReadonlySet<string>) => source(prefix, taken)(), offered: () => ({}), offer: () => {} };
  return { ...await original<typeof import('../src/core/newNumbers')>(), NUMBERS };
});

const frozen = <T,>(x: T): T => { if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(frozen); } return x; };
const p = frozen(start());
const files = toFiles(p);

describe('every kind of edit', () => {
  it('has a stored answer, and none is left over', () => expect(Object.keys(EDITS)).toEqual(Object.keys(before)));
  // The project is frozen, so an edit that changed it in place would throw. Undo puts back that same project.
  it.each(Object.keys(EDITS))('%s: gives what it gave before, can be saved, and Undo gives the same files', (name) => {
    const q = made(p, name);
    // Since #388 a definition that goes is noted as removed too. The answers are from before that, so these notes are looked at by themselves.
    const isNew = (id: string) => /^ICD-DEF-\d+$/.test(id) && !Object.hasOwn(p.removedIds ?? {}, id);
    const is = new Set(q.records?.definitions.map((d) => d.id));
    // One is made and deleted in the same edit.
    expect(Object.keys(q.removedIds ?? {}).filter(isNew)).toEqual(name === 'a message deleted' ? ['ICD-DEF-0171'] : []);
    expect(is.has('ICD-DEF-0171') && name === 'a message deleted').toBe(false);
    const old = q.removedIds && { ...q, removedIds: Object.fromEntries(Object.entries(q.removedIds).filter(([id]) => !isNew(id))) };
    expect(answer(p, old ?? q)).toBe((before as Record<string, string>)[name]);
    const back = named(fromFiles(toFiles(q)));
    expect([back.messages, back.realizations, back.roles]).toEqual([q.messages, q.realizations, q.roles]);
    expect(toFiles(p)).toEqual(files);
  });
});

const s = frozen(sampleProject());
const [AIR, RATES, CAN] = ['ICD-MSG-0142', 'ICD-MSG-0143', 'ICD-PHY-0301'];
const at = (messageId: string, device: string) => ({ messageId, device });
const untouched = (a: Project, b: Project, ...but: (keyof Project)[]) => { for (const k of Object.keys(a) as (keyof Project)[]) if (!but.includes(k)) expect(b[k], k).toBe(a[k]); };
const message: Message = { id: 'ICD-MSG-0999', name: 'New', subsystemId: 'air', signalIds: [], requirements: [] };

describe('who publishes and who receives', () => {
  it('changes the cells that are named, and no other', () => {
    const q = subscribe(publish(s, [at(AIR, 'DCU')]), [at(AIR, 'ADC-1'), at(RATES, 'DCU')]);
    expect(q.roles[AIR]).toEqual({ 'ADC-1': 'S', 'FCC-A': 'S', 'FCC-B': 'S', EICAS: 'S', DCU: 'P' });
    expect(q.roles[RATES]).toEqual({ ...s.roles[RATES], DCU: 'S' });
    expect(q.roles['ICD-MSG-0150']).toBe(s.roles['ICD-MSG-0150']);
    untouched(s, q, 'roles');
  });
  it('ends a role by taking it out, and does nothing without a cell', () => {
    expect(Object.keys(unsubscribe(s, [at(AIR, 'FCC-A'), at(AIR, 'ADC-1')]).roles[AIR])).toEqual(['FCC-B', 'EICAS']);
    for (const f of [publish, subscribe, unsubscribe]) expect(f(s, [])).toBe(s);
  });
  it('takes one LRU out of every message', () => {
    const q = unsubscribeAll(s, 'FCC-A');
    expect(Object.values(q.roles).some((row) => 'FCC-A' in row)).toBe(false);
    expect(q.roles['ICD-MSG-0170']).toBe(s.roles['ICD-MSG-0170']);
  });
  it('connects a message: the publisher is set, a receiver keeps the role it has, and the row is there when it is empty', () => {
    expect(connect(s, AIR, 'DCU', ['ADC-1', 'PTA']).roles[AIR]).toEqual({ ...s.roles[AIR], DCU: 'P', PTA: 'S' });
    expect(connect(s, message.id, undefined, []).roles[message.id]).toEqual({});
  });
});

describe('what a message is', () => {
  it('is added, changed for its ID, and removed with its roles', () => {
    const q = addDefinition(s, message);
    expect(q.messages.at(-1)).toBe(message);
    expect(editDefinition(q, message.id, (m) => ({ ...m, name: 'Other' })).messages.map((m) => m.name)).toEqual([...s.messages.map((m) => m.name), 'Other']);
    const less = removeMessage(s, AIR);
    expect([less.messages.some((m) => m.id === AIR), AIR in less.roles]).toEqual([false, false]);
    // What it is sent on is not its business.
    expect(less.realizations).toEqual(s.realizations);
  });
  it('tells two records with one ID apart when it is given a record', () => {
    const twice = addDefinition(s, { ...s.messages[0], name: 'Copy' });
    const name = (m: Message) => ({ ...m, name: 'X' });
    expect(editDefinition(twice, AIR, name).messages.filter((m) => m.name === 'X')).toHaveLength(2);
    expect(editDefinition(twice, twice.messages[0], name).messages.filter((m) => m.id === AIR).map((m) => m.name)).toEqual(['X', 'Copy']);
  });
});

describe('what it is sent on', () => {
  const next: Realization = { id: 'ICD-PHY-0999', messageId: AIR, bus: 'CAN-A', title: 'New', frames: [{ id: 'ICD-PHY-0999-F1', rateHz: 5 }] };
  it('is added at the end, put in the place of another, and taken away', () => {
    expect(transmit(s, next).realizations).toEqual([...s.realizations, next]);
    const q = replaceTransmission(s, CAN, 'definition', next);
    expect([q.realizations[0], q.realizations.length]).toEqual([next, s.realizations.length]);
    expect(stopTransmitting(s, (r) => r.bus === 'CAN-A').realizations.map((r) => r.bus)).not.toContain('CAN-A');
    expect(stopTransmitting(s, CAN).realizations).toHaveLength(s.realizations.length - 1);
    untouched(s, q, 'realizations');
  });
  it('sets values of one frame, takes away one that is undefined, and leaves the other transmissions as they are', () => {
    const q = setFrame(s, `${CAN}-F1`, 'undecided', { rateHz: 20, address: undefined });
    expect(q.realizations[0].frames[0]).toMatchObject({ id: `${CAN}-F1`, rateHz: 20 });
    expect(q.realizations[0].frames[0]).not.toHaveProperty('address');
    q.realizations.slice(1).forEach((r, i) => expect(r).toBe(s.realizations[i + 1]));
  });
  it('keeps what one transmission has for itself apart from its frames', () => {
    const own = editTransmission(s, CAN, (r) => ({ ...r, note: 'Words', frames: [] }));
    expect(own.realizations[0]).toEqual({ ...s.realizations[0], note: 'Words' });
    const shared = editEncoding(s, CAN, 'definition', (frames, r) => { expect(r).toBe(s.realizations[0]); return frames.slice(1); });
    expect(shared.realizations[0]).toEqual({ ...s.realizations[0], frames: s.realizations[0].frames.slice(1) });
  });
  it('does not touch the design for a calculation', () => {
    const one = forReading(s, { realizations: [] });
    expect([one.realizations.length, one.messages]).toEqual([0, s.messages]);
    untouched(s, one, 'realizations');
  });
});
