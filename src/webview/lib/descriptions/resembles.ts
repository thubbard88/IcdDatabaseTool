import type { Project, Signal } from '../../../core/model/types';
import { lookalikes } from '../addSignal';
import { rangeText } from '../../../core/fieldDetails';
import { frameAddress, frameWord, placeOf } from '../../../core/frames';
import { asBus, encodingProtocols } from '../../../core/eligibility';
import type { InstanceDesign } from '../../../core/instances/types';
import { definitionRevision, deviceName } from '../../../core/instances/values';
import { position } from '../../../core/layout';
import { isNumeric, plainName, readNumber, type SignalForm } from '../../../core/newSignal';
import { once } from '../../../core/once';
import { list } from '../../../core/routing';
import { plainText } from '../../../core/richText';
import { enumRows } from './entry';

/**
 * Signals that resemble the one being typed into a word or frame (issue 318): why each is listed, where it is used and
 * packed, and how it compares. Nothing here changes anything: reuse is the signal that a person then chooses.
 */

export interface Resembling { signal: Signal; same: boolean; why: string }

/** What `lookalikes` finds, each with why, and also a name of one or two letters that is taken. A retired signal is listed only for that. */
export function resembling(p: Project, typed: string): Resembling[] {
  const mine = plainName(typed);
  if (!mine) return [];
  const found = mine.length < 3 ? p.signals.filter((s) => plainName(s.name) === mine).map((signal) => ({ signal, same: true })) : lookalikes(p, typed);
  return found.filter((x) => x.same || !x.signal.retiredBy).map((x) => ({ ...x, why: why(mine, plainName(x.signal.name)) }));
}

function why(mine: string, other: string): string {
  if (other === mine) return 'It has the name you typed: case, spacing, underscores and brackets do not count.';
  if (other.includes(mine)) return 'Its name contains the name you typed.';
  if (mine.includes(other)) return 'The name you typed contains its name.';
  const theirs = other.split(' ');
  const shared = mine.split(' ').filter((w) => w.length > 2 && theirs.includes(w));
  return `Its name shares ${shared.length === 1 ? 'the word' : 'the words'} ${list(shared)} with yours.`;
}

export interface Use { who: string; does: 'sends' | 'reads'; installed: boolean }

/** For each signal, the descriptions (their newest revision) and installed LRUs that send or read it. */
const usesIn = once((d: InstanceDesign) => {
  const out = new Map<string, Map<string, Use>>();
  const add = (revision: string, who: string, does: Use['does'], installed: boolean) => {
    for (const id of definitionRevision(d, revision)?.signalIds ?? []) {
      let of = out.get(id);
      if (!of) out.set(id, (of = new Map()));
      of.set(`${installed} ${who} ${does}`, { who, does, installed });
    }
  };
  for (const owner of d.interfaces) {
    const r = owner.revisions.at(-1)!;
    const who = `${r.name} ${r.label}`;
    for (const o of r.outputs) add(o.definition, who, 'sends', false);
    for (const i of r.inputs) for (const a of i.accepts) add(a, who, 'reads', false);
  }
  const messages = new Map(d.messages.map((m) => [m.id, m]));
  for (const m of d.messages) if (m.publisher !== undefined) add(m.definition, deviceName(d, m.publisher), 'sends', true);
  for (const s of d.subscriptions) {
    const m = messages.get(s.messageId);
    if (m) add(m.definition, deviceName(d, s.device), 'reads', true);
  }
  return out;
});

export const usesOf = (d: InstanceDesign, signalId: string): Use[] => [...(usesIn(d).get(signalId)?.values() ?? [])];

/** "Descriptions: ADAHRS 1.0 sends it. Installed LRUs: ADAHRS-L sends it; FCC-A reads it." */
export function usedText(d: InstanceDesign, signalId: string, most = 4): string {
  const all = usesOf(d, signalId);
  const part = (installed: boolean, head: string) => {
    const mine = all.filter((x) => x.installed === installed);
    if (!mine.length) return '';
    const said = (['sends', 'reads'] as const).flatMap((does) => {
      const who = mine.filter((x) => x.does === does).map((x) => x.who);
      if (!who.length) return [];
      const shown = who.length > most ? [...who.slice(0, most), `${who.length - most} more`] : who;
      return [`${list(shown)} ${who.length === 1 ? `${does} it` : `${does.slice(0, -1)} it`}`];
    });
    return `${head}: ${said.join('; ')}.`;
  };
  return [part(false, 'Descriptions'), part(true, 'Installed LRUs')].filter(Boolean).join(' ') || 'No description or installed LRU sends or reads it in a message.';
}

/** How one word or frame carries a signal, as typed or as packed today. */
export interface Wire {
  /** "label 206 of AirData, ARINC 429" */
  at: string; bits: string; scale: string; offset: string; rate: string;
  /** Raw value, byte order, SDI and SSM. */
  other: string;
}

export function packedToday(p: Project, d: InstanceDesign, signalId: string): Wire[] {
  return d.definitions.flatMap((x) => {
    const m = x.revisions.at(-1)!;
    if (!m.signalIds.includes(signalId)) return [];
    return m.encodings.flatMap((e) => e.frames.flatMap((f) => {
      const found = placeOf(f.layout, signalId);
      if (!found || !f.layout) return [];
      const protocols = encodingProtocols(p, m, e);
      const bus = protocols.length === 1 ? asBus(protocols[0]) : undefined;
      const code = found.code;
      const notes = f.layout.fields.filter((y) => y.tag === 'SDI' || y.tag === 'SSM').map((y) => `${y.tag} ${y.detail.split(' · ').filter((t) => !/^bits? \d/.test(t)).join(', ')}`).filter((t) => t.length > 4);
      return [{
        at: `${frameWord(bus)} ${frameAddress(bus, f) ?? f.label ?? f.id} of ${m.name} ${m.label}, ${list(protocols) || e.name || 'protocol not recorded'}`,
        bits: position(f.layout, found.field),
        scale: code?.scale === undefined ? '' : String(code.scale), offset: code?.offset === undefined ? '' : String(code.offset),
        rate: f.rateHz ? `${f.rateHz} Hz` : '',
        other: [code?.raw, f.layout.byteOrder && `${f.layout.byteOrder}-endian`, ...notes].filter(Boolean).join(', '),
      }];
    }));
  });
}

export interface Meaning {
  label: string; typed: string; existing: string;
  /** `differs` speaks against reuse; `none` where one side says nothing. */
  verdict: 'same' | 'differs' | 'none';
  said: string;
}

const NOT_STATED = 'Not stated';

/**
 * What the signal is, side by side. What is required is compared with what is required. `rate` and `step` are what the word
 * or frame sends: they are no requirement of the typed signal, and are held only against the need of the one that exists.
 */
export function meaningRows(s: Signal, form: SignalForm, values: string, rate: string, step: string): Meaning[] {
  const row = (label: string, typed: string, existing: string, verdict: Meaning['verdict'], said = verdict === 'same' ? 'Same' : verdict === 'differs' ? 'Differs' : 'Not compared'): Meaning =>
    ({ label, typed: typed || 'Not typed', existing: existing || NOT_STATED, verdict, said });
  const both = (label: string, typed: string, existing: string, same = typed === existing) => row(label, typed, existing, !typed || !existing ? 'none' : same ? 'same' : 'differs');
  const numeric = isNumeric(form.type);
  const unit = (u: string) => (u ? ` ${u}` : '');
  const min = readNumber(form.min), max = readNumber(form.max);
  const range = numeric && form.min.trim() && form.max.trim() ? `${form.min.trim()} to ${form.max.trim()}` : '';
  const bounded = s.min !== undefined && s.max !== undefined;
  const names = (xs: { value: string | number; name: string }[]) => xs.map((v) => `${v.value} ${v.name}`).join(', ');
  const out = [
    row('Description', 'The form has no box for it', s.description ? plainText(s.description) : '', 'none'),
    both('Type', form.type, s.type),
    both('Unit', numeric ? form.unit.trim() : '', s.unit ?? ''),
    row('Range', range, rangeText(s) ?? '', !range || !bounded ? 'none' : min === s.min && max === s.max ? 'same' : 'differs'),
  ];
  if (form.type === 'enum' || s.type === 'enum') {
    out.push(both('Values', form.type === 'enum' ? names(enumRows(values)) : '', names((s.enumValues ?? []).filter((v) => !v.reserved))));
  }
  const wants = numeric ? readNumber(form.resolution) : undefined;
  const need = Number(s.resolution), have = readNumber(step);
  if (numeric || s.resolution) out.push(both('Required resolution', wants === undefined ? '' : `${form.resolution.trim()}${unit(form.unit.trim())}`, s.resolution ? `${s.resolution}${unit(s.unit ?? '')}` : '', wants === need));
  const often = readNumber(form.rateHz);
  out.push(both('Required rate', often === undefined ? '' : `${form.rateHz.trim()} Hz`, s.onChange ? 'On change' : s.rateHz === undefined ? '' : `${s.rateHz} Hz`, !s.onChange && often === s.rateHz));
  const fine = numeric && have !== undefined && have > 0 && need > 0;
  out.push(row('Step sent', fine ? `${step.trim()}${unit(form.unit.trim())}, the scale typed` : '', s.resolution ? `${s.resolution}${unit(s.unit ?? '')} or finer required` : '',
    !fine ? 'none' : have > need ? 'differs' : 'same', !fine ? undefined : have > need ? 'Differs: the step typed is coarser' : have < need ? 'Fine enough' : 'Same'));
  const hz = readNumber(rate);
  const timed = hz !== undefined && hz > 0 && s.rateHz !== undefined && !s.onChange;
  out.push(row('Rate sent', hz !== undefined && hz > 0 ? `${hz} Hz` : '', s.onChange ? 'On change' : s.rateHz === undefined ? '' : `${s.rateHz} Hz or faster required`,
    !timed ? 'none' : hz < s.rateHz! ? 'differs' : 'same', !timed ? undefined : hz < s.rateHz! ? 'Differs: too slow' : hz > s.rateHz! ? 'Fast enough' : 'Same'));
  out.push(row('Requirements', 'The form has no box for them', list(s.requirements?.map((r) => `${r.id} ${r.title}`.trim()) ?? []), 'none'));
  return out;
}

