import { UNITS } from './cells';
import { settled } from '../../../storage/names';
import { recordsBehind } from '../../../storage/records';
import type { Bus, Device, DeviceType, EnumValue, Message, Port, PortType, Project, Requirement, Role, Signal, SoftwareMapping, Subsystem } from '../../../core/model/types';
import { diagramFor } from '../busEdit';
import { addDefinition, editDefinition, publish, subscribe, unsubscribe, type RoleCellId } from '../designEdits';
import { same } from '../diff';
import { explicitMembership, subsystemId } from '../editMessage';
import { subscriptionId } from '../instances/form';
import { givenPortIds } from '../bindings/fixPaths';
import { pathsOfLru, placeRecords, type SignalPath } from '../bindings/paths';
import { NOT_ASSIGNED, notAssignedNote, onlyPath, pathForFile, type NoPath } from '../softwareCsv';
import { changeProblems, fixedFor, fixedIn, formOf, replaceSignal, SPEC } from '../editSignal';
import { bracketed, isNumeric, plainName } from '../newSignal';
import { busByName, messageById, signalById } from '../lookup';
import { carriesChannels, carriesLevels, defaultsOf, isKnownProtocol, kindText, protocolNames, valueOf, withSetting } from '../../../core/protocols';
import { lostUnit, parseBitRate, parsePercent, rateText } from '../../../core/protocols/read';
import { rename, renameProblem, nameTextProblem, type Renamable } from '../rename';
import { webAddress } from '../requirementLinks';
import { list } from '../routing';
import { samplingMethods } from '../sampling';
import { CARD_H, CARD_W } from '../topology';
import { heldOf, heldSignals, heldText } from './held';
import { inUnit } from './inUnit';
import { columnOf, sheetOf } from './columns';
import type { FileRow } from './mapping';
import { idKey, type Planner, type Rec } from './planner';
import { put } from './rows';
import { Inputs, Published } from './planInstalled';
import { signalVariables } from '../discreteVariables';

/** What the rows about signals, messages, LRUs and buses do. Each function reads one sheet, or two that are about one record. */

const OMIT = { value: 'omit', label: 'Leave it out' };
const minus = (n: number) => String(n).replace(/^-/, '−');

/** Rows about parts of other records, by what they call the record. Each is taken once. */
class Parts {
  private readonly by = new Map<string, Rec[]>();
  constructor(rows: Rec[], keyOf: (r: Rec) => string | undefined) {
    for (const r of rows) { const k = plainName(keyOf(r) ?? ''); this.by.set(k, [...(this.by.get(k) ?? []), r]); }
  }
  take(...names: (string | undefined)[]): Rec[] {
    return names.flatMap((n) => { const k = plainName(n ?? ''); const xs = this.by.get(k) ?? []; this.by.delete(k); return xs; });
  }
  left(): [string, Rec[]][] { return [...this.by]; }
}

// ---------------------------------------------------------------------------

/** A subsystem that the file names, made when there is none. Its name is all there is to one. */
function subsystemsNamed(pl: Planner) {
  for (const r of [...pl.all('messages'), ...pl.all('definitions'), ...pl.all('lrus')]) {
    const name = pl.text(r, 'subsystemId');
    if (name === undefined || 'is' in pl.find('subsystem', name)) continue;
    pl.q = { ...pl.q, subsystems: [...pl.q.subsystems, { id: subsystemId(pl.q, name), name }] };
    pl.rows.push({ key: `subsystem:${plainName(name)}`, kind: 'Subsystems', name, place: `${r.place}, Subsystem`, state: 'new', details: [{ text: 'Named here and not in the project.' }] });
  }
}

export function subsystems(pl: Planner) {
  const t = pl.table<Subsystem>(pl.q.subsystems, (s) => s.id, (s) => s.name);
  const seen = new Set<string>();
  for (const r of pl.recs('subsystems', (x) => idKey(x, pl))) {
    const name = pl.text(r, 'name') ?? '';
    const it = pl.identify(r, 'subsystem', t);
    if (!it) continue;
    const [given, now] = [pl.text(r, 'id') ?? '', { ...pl.q, subsystems: [...t.all.values()] }];
    // It keeps the ID of the file where that has the usual form and nothing here has or had it.
    const id = it.was?.id ?? (given && subsystemId(now, given) === given ? given : name ? subsystemId(now, name) : '');
    if (!it.was && given && given !== id) r.details.push({ text: `${given} is not an ID of this project. It is used inside the file only.` });
    const f = pl.fill(r, it.was, it.was ?? ({ id, name } as Subsystem));
    if (!pl.close(r, it.was, f, name, id)) continue;
    pl.call('subsystem', pl.text(r, 'id'), id);
    pl.enter(t, id, f.next.name, f.next);
    seen.add(id);
  }
  pl.q = { ...pl.q, subsystems: [...t.all.values()] };
  pl.stays('subsystems', pl.base.subsystems.filter((s) => !seen.has(s.id)).map((s) => s.name));
  subsystemsNamed(pl);
}

// ---------------------------------------------------------------------------

/** The range in words, as the form for a signal writes it. */
function rangeText(s: Signal): string | undefined {
  if (isNumeric(s.type)) return s.min !== undefined && s.max !== undefined ? `${minus(s.min)} to ${minus(s.max)}` : undefined;
  if (s.type === 'bool') return 'false, true';
  return s.enumValues?.length ? s.enumValues.filter((v) => !v.reserved).map((v) => v.name).join(', ') : undefined;
}
const SCALE = ['unit', 'min', 'max', 'range', 'resolution', 'accuracy', 'maxRate'] as const;

export function signals(pl: Planner) {
  const t = pl.table<Signal>(pl.q.signals, (s) => s.id, (s) => (s.retiredBy ? undefined : s.name));
  const values = new Parts(pl.recs('enums', (r) => { const v = pl.value<number>(r, 'value'); const s = pl.text(r, 'signalId') ?? pl.text(r, 'signal'); return s && v !== undefined ? `${plainName(s)}|${v}` : undefined; }), (r) => pl.text(r, 'signalId') ?? pl.text(r, 'signal'));
  const replaced: { r: Rec; was: Signal; next: Signal }[] = [];
  const seen = new Set<string>();

  /** The values of an enumeration, those of the file put into those there are. Told as rows of their own once it is known what becomes of the signal. */
  const enumerated = (s: Signal, was: Signal | undefined, rows: Rec[]) => {
    const tell: ((state?: string) => void)[] = [];
    let list = s.enumValues ?? [];
    for (const r of rows) {
      const value = pl.value<number>(r, 'value');
      const name = `${s.name} ${value ?? ''}`.trim();
      if (value === undefined) { tell.push(() => pl.out(r, name, 'The value is missing.')); continue; }
      if (s.type !== 'enum') { tell.push(() => pl.out(r, name, `${s.name} is not an enumeration.`)); continue; }
      const old = list.find((v) => v.value === value);
      const f = pl.fill(r, old, old ?? ({ value, name: '', meaning: '' } as EnumValue));
      if (f.next.meaning === undefined) f.next.meaning = '';
      const twin = list.find((v) => v !== old && v.name.toLowerCase() === f.next.name.toLowerCase());
      if (twin) { tell.push(() => pl.out(r, name, `${f.next.name} is the name of value ${twin.value} already.`)); continue; }
      tell.push((why) => { if (why) pl.out(r, name, why); else pl.close(r, old, f, name); });
      if (!f.missing.length) list = old ? list.map((v) => (v === old ? f.next : v)) : [...list, f.next];
    }
    const gone = was?.enumValues?.filter((v) => rows.length && !rows.some((r) => pl.value<number>(r, 'value') === v.value)) ?? [];
    if (gone.length) pl.kept.push(`Values of ${s.name}: ${gone.map((v) => `${v.value} ${v.name}`).join(', ')}`);
    return { next: list === s.enumValues || !list.length ? s : { ...s, enumValues: list }, tell };
  };

  const held = heldSignals(pl.base);
  const one = (given: Rec | undefined, id: string, was: Signal | undefined, rows: Rec[]) => {
    const r = given && inUnit(given, pl.text(given, 'unit') ?? was?.unit);
    const name = was?.name ?? bracketed(pl.text(r!, 'name') ?? '');
    const f = r ? pl.fill(r, was, was ?? ({ id, name } as Signal), (c) => c.key !== 'name') : { next: was!, changed: false, missing: [] as string[] };
    let next = f.next;
    const { tell } = (() => { const e = enumerated(next, was, rows); next = e.next; return e; })();
    const done = (why?: string) => tell.forEach((x) => x(why));
    const said = (k: string) => { const got = r?.cells.get(k); return !!got && 'value' in got; };
    if (r && f.missing.length) { pl.close(r, was, f, name, id); return done('Its signal is left out.'); }
    if (r && (said('min') || said('max')) && next.min !== undefined && next.max !== undefined && !(next.max > next.min)) {
      pl.unread(r, columnOf('signals', 'max'), String(next.max), `it is not above the minimum, ${next.min}`, 'Neither of them is taken.');
      next = { ...next, min: was?.min, max: was?.max };
      for (const k of ['min', 'max'] as const) if (next[k] === undefined) delete next[k];
    }
    // The range goes with the numbers and the values it is made from, unless it says something of its own.
    if (r && !said('min') && !said('max') && said('range') && next.min === undefined && next.max === undefined && isNumeric(next.type)) {
      const m = /^([-−]?\d+(?:\.\d+)?) (?:to|\.\.|…|–) ([-−]?\d+(?:\.\d+)?)$/.exec(next.range ?? '');
      const [min, max] = m ? [m[1], m[2]].map((x) => Number(x.replace('−', '-'))) : [];
      if (m && max > min) { next = { ...next, min, max }; r.details.push({ text: `Minimum ${min} and maximum ${max}, read from the range.` }); }
    }
    // One without a range in words gets one only where the file changes what that is made from: a file as it was exported changes nothing.
    if (!said('range') && (!was || (was.range === undefined ? rangeText(next) !== rangeText(was) : was.range === rangeText(was)))) { const text = rangeText(next); if (text !== undefined && text !== next.range) next = { ...next, range: text }; }
    if (next.type !== was?.type && next.enumValues && next.type !== 'enum') { const { enumValues: _values, ...rest } = next; next = rest; }

    const spec = was ? SPEC.filter((k) => !same(was[k], next[k])) : [];
    const about = r ?? rows[0];
    const back = (keys: readonly string[]) => { for (const k of keys) next = put(next, k, (was as unknown as Record<string, unknown>)[k]); };
    const differ = list(spec.filter((k) => k !== 'range' || spec.length === 1).map((k) => (k === 'enumValues' ? 'values' : columnOf('signals', k).heading)));
    const where = was && spec.length ? fixedIn(pl.base, id) : undefined;
    if (was && where && (spec.includes('range') || fixedFor({ ...pl.base, signals: [was] }, id, formOf(next)))) {
      const wrong = was.retiredBy ? `it is retired in favour of ${was.retiredBy}` : Object.values(changeProblems({ ...pl.base, signals: [was] }, was, formOf(next)))[0] ?? (held.has(id) ? 'a message uses it that an import does not change' : undefined);
      const choice = pl.ask(about, 'fixed', `${was.name} (${id}) is fixed in ${where}, and the file differs in ${differ}${wrong ? `. It cannot be replaced by this: ${wrong}` : ''}`, [
        ...(wrong ? [] : [{ value: 'replace', label: 'Replace it with a new signal' }]), { value: 'keep', label: 'Keep the definition of the project' }, OMIT]);
      if (!choice || choice === 'omit') { if (r) pl.waiting(r, choice, name, id); return done(choice ? 'Its signal is left out, as decided.' : 'Waits for a decision about its signal.'); }
      if (choice === 'replace') { replaced.push({ r: about, was, next }); back(SPEC); } else { back(SPEC); about.details.push({ text: `The definition stays, as decided. Not taken: ${differ}.` }); if (rows.length) { done('The definition of its signal stays, as decided.'); tell.length = 0; } }
    } else if (was && spec.includes('unit') && was.unit) {
      const choice = pl.ask(about, 'unit', `${was.name} is in ${was.unit} in the project and in ${next.unit ?? 'no unit'} in the file`, [
        { value: 'file', label: 'Take the unit and the numbers of the file' }, { value: 'keep', label: 'Keep the unit and the numbers of the project' }, OMIT]);
      if (!choice || choice === 'omit') { if (r) pl.waiting(r, choice, name, id); return done(choice ? 'Its signal is left out, as decided.' : 'Waits for a decision about its signal.'); }
      if (choice === 'keep') { back(SCALE); about.details.push({ text: 'The unit and the numbers stay, as decided. Nothing was converted.' }); }
    }
    if (r) pl.close(r, was, { changed: !same(was, next) || replaced.some((x) => x.r === r), missing: [] }, name, id);
    done();
    pl.enter(t, id, next.retiredBy ? undefined : next.name, next);
    seen.add(id);
  };

  for (const r of pl.recs('signals', (x) => idKey(x, pl))) {
    const given = pl.text(r, 'name');
    const parts = () => values.take(pl.text(r, 'id'), pl.text(r, 'retiredBy') ? undefined : given);
    const it = pl.identify(r, 'signal', t);
    const skip = (why: string) => parts().forEach((x) => pl.out(x, pl.nameIn(x), why));
    if (!it) { skip('Its signal is left out or waits for a decision.'); continue; }
    const { id, was } = it;
    if (!was && !given) { pl.out(r, '', 'Name is missing, and a new signal needs it.', id); skip('Its signal is left out.'); continue; }
    if (!was && /[[\]]/.test(bracketed(given!).slice(1, -1))) { pl.out(r, given!, 'A name can have brackets only round the whole of it.', id); skip('Its signal is left out.'); continue; }
    if (was && given && plainName(given) !== plainName(was.name)) {
      const choice = pl.ask(r, 'name', `${id} is ${was.name} in the project and ${bracketed(given)} in the file`, [{ value: 'keep', label: 'Keep the name of the project' }, OMIT]);
      if (choice !== 'keep') { pl.waiting(r, choice, given, id); skip('Its signal is left out or waits for a decision.'); continue; }
      r.details.push({ text: `The name stays ${was.name}, as decided. A signal is renamed on its page.` });
      pl.call('signal', given, id);
    }
    one(r, id, was, [...parts(), ...(was ? values.take(id, was.retiredBy ? undefined : was.name) : [])]);
  }
  pl.q = { ...pl.q, signals: [...t.all.values()] };
  // Values of signals that have no row of their own.
  for (const [, rows] of values.left()) {
    const hit = pl.pick(rows[0], 'signal', 'signalId', 'signal');
    const was = hit && 'is' in hit ? t.all.get(hit.is) : undefined;
    if (!was) { rows.forEach((x) => pl.out(x, pl.nameIn(x), hit && 'problem' in hit ? hit.problem : 'It does not say which signal it is about.')); continue; }
    one(undefined, was.id, was, rows);
  }
  // A signal that says what replaced it can come before the one that did.
  const lineage = [...t.all.values()].map((s) => {
    const lost = (['retiredBy', 'replaces'] as const).filter((k) => s[k] && !t.all.has(s[k]!));
    for (const k of lost) pl.notes.push({ what: 'Links to signals that are not there', place: 'Signals', text: `${s.name} (${s.id}): ${s[k]} is not in the project and not in the file, so the link is left out.` });
    return lost.length ? lost.reduce((x, k) => put(x, k, undefined), s) : s;
  });
  pl.q = { ...pl.q, signals: lineage };
  for (const { r, was, next } of replaced) {
    const id = pl.fresh('signal');
    const q = replaceSignal(pl.q, was.id, formOf(next), id);
    if (q === pl.q) { pl.notes.push({ what: 'Signals that could not be replaced', place: r.place, text: `${was.name} (${was.id}) stays as it is.` }); continue; }
    pl.q = { ...q, signals: q.signals.map((s) => (s.id === id ? { ...next, id, replaces: was.id } : s)) };
    r.details.push({ text: `${id} replaces ${was.id} and takes over every reference to it.` });
    // What the file says of the old one is meant for the new one from here on.
    pl.call('signal', was.id, id);
    pl.call('signal', was.name, id);
  }
  pl.stays('signals', pl.base.signals.filter((s) => !seen.has(s.id)).map((s) => s.name));
}

// ---------------------------------------------------------------------------

const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The bus type a text means: by its own name, however it is written. */
export function protocolNamed(text: string): string | undefined {
  return protocolNames().find((x) => letters(x) === (letters(text) === 'a429' ? 'arinc429' : letters(text)));
}
/** The row with the bus type as the project writes it, or why there is none. */
function withProtocol(pl: Planner, r: Rec): string | undefined {
  const text = pl.text(r, 'protocol');
  if (text === undefined || isKnownProtocol(text)) return undefined;
  const is = protocolNamed(text);
  if (!is) return `The project knows no bus type ${text}. It knows ${list(protocolNames())}.`;
  r.cells = new Map(r.cells).set('protocol', { value: is, text });
  return undefined;
}

export function types(pl: Planner) {
  const t = pl.table<DeviceType>(pl.q.deviceTypes ?? [], (x) => x.id, (x) => x.name);
  const seen = new Set<string>();
  for (const r of pl.recs('types', (x) => idKey(x, pl))) {
    const it = pl.identify(r, 'type', t);
    if (!it) continue;
    const f = pl.fill(r, it.was, it.was ?? ({ id: it.id, name: '', ports: [] } as DeviceType));
    if (!pl.close(r, it.was, f, f.next.name, it.id)) continue;
    pl.enter(t, it.id, f.next.name, f.next);
    seen.add(it.id);
  }
  if (t.all.size) pl.q = { ...pl.q, deviceTypes: [...t.all.values()] };
  pl.stays('types', (pl.base.deviceTypes ?? []).filter((x) => !seen.has(x.id)).map((x) => x.name));
  if (!pl.has('typePorts')) return;
  for (const r of pl.recs('typePorts', (x) => { const [a, b] = [pl.text(x, 'type'), pl.text(x, 'id')]; return a && b ? `${plainName(a)}|${b.toLowerCase()}` : undefined; })) {
    const [type, port] = [pl.find('type', pl.text(r, 'type') ?? ''), pl.text(r, 'id')];
    const name = pl.nameIn(r);
    if ('problem' in type) { pl.out(r, name, type.problem); continue; }
    if (!port) { pl.out(r, name, 'Port is missing.'); continue; }
    const wrong = withProtocol(pl, r);
    if (wrong) { pl.out(r, name, wrong); continue; }
    const owner = t.all.get(type.is)!;
    const was = owner.ports.find((x) => x.id.toLowerCase() === port.toLowerCase());
    const f = pl.fill(r, was, was ?? ({ id: port, protocol: '' } as PortType));
    if (pl.close(r, was, f, name)) t.all.set(type.is, { ...owner, ports: was ? owner.ports.map((x) => (x === was ? f.next : x)) : [...owner.ports, f.next] });
  }
  if (t.all.size) pl.q = { ...pl.q, deviceTypes: [...t.all.values()] };
}

// ---------------------------------------------------------------------------

/** Renames an LRU or a bus when the file gives an ID another name and a person agrees. False when the row is told of already. */
function renamed(pl: Planner, r: Rec, kind: Renamable, id: string, was: string): boolean {
  const to = pl.text(r, 'name');
  if (!to || to === was) return true;
  const wrong = renameProblem(pl.q, kind, was, to);
  const choice = pl.ask(r, 'name', `${id} is ${was} in the project and ${to} in the file${wrong ? `. It cannot be renamed: ${wrong}` : ''}`, [
    ...(wrong ? [] : [{ value: 'rename', label: 'Rename it to that of the file' }]), { value: 'keep', label: 'Keep the name of the project' }, OMIT]);
  if (!choice || choice === 'omit') { pl.waiting(r, choice, to, id); return false; }
  const ref = kind === 'devices' ? 'lru' : 'bus';
  if (choice === 'rename') { pl.q = rename(pl.q, kind, was, to); r.details.push({ text: `Name: ${was} → ${to}` }); pl.call(ref, was, to); } else { r.details.push({ text: `The name stays ${was}, as decided.` }); pl.call(ref, to, was); }
  return true;
}

const NOT_SET = 'Not set';

export function buses(pl: Planner) {
  const texts = new Parts(pl.recs('settings', (r) => { const [b, s] = [pl.text(r, 'bus'), pl.text(r, 'setting')]; return b && s ? `${plainName(b)}|${s.toLowerCase()}` : undefined; }), (r) => pl.text(r, 'bus'));
  const seen = new Set<string>();
  const kindOf = new Map<string, Bus>();
  const recs = pl.recs('buses', (x) => idKey(x, pl));

  /** The settings of the file put into a bus, with the speed and the limit that go with them. */
  const settings = (bus: Bus, was: Bus | undefined, rows: Rec[], r: Rec | undefined): Bus => {
    let b = bus;
    const rate = valueOf(defaultsOf(b.protocol))?.rateLabel;
    const given = new Map<string, string>();
    /** Speeds on Bus settings with no unit and none chosen. */
    const open: { x: Rec; text: string }[] = [];
    // The sheet Buses comes first: its number is the speed, and one with no unit is asked about there, once.
    const number = r?.cells.get('bitRate');
    const numbered = !!number && ('value' in number || ('bad' in number && number.bad === 'it has no unit'));
    /** Said once it is known that nothing else gave the speed. */
    const told = () => { if (b.bitRate === undefined) for (const o of open) pl.unread(o.x, columnOf('settings', 'value'), o.text, 'it has no unit', 'It is not set.'); return b; };
    if (!was) for (const s of valueOf(defaultsOf(b.protocol))?.settings ?? []) if (rows.length === 0) b = { ...b, settings: [...b.settings, [s.label, NOT_SET]] };
    for (const x of rows) {
      const label = pl.text(x, 'setting');
      const name = `${b.name} ${label ?? ''}`.trim();
      if (!label) { pl.out(x, name, 'Setting is missing.'); continue; }
      const old = b.settings.find(([l]) => l.toLowerCase() === label.toLowerCase());
      const f = pl.fill(x, old && { value: old[1] }, { value: old?.[1] ?? '' });
      const written = f.next.value ?? '';
      const kept = !!was && !!old && !f.changed;
      // As when it is typed: a small number with no unit is never taken as bit/s, unless the sheet Buses says just that.
      const agreed = !!number && 'value' in number && parseBitRate(written) === number.value;
      const bare = !kept && !agreed && rate !== 'Baud rate' && label.toLowerCase() === rate?.toLowerCase() && lostUnit(written);
      const unit = bare && !numbered ? pl.speedUnit(x, b.name, written) : undefined;
      const stays = bare && !unit && was?.bitRate !== undefined;
      if (stays) x.details.length = 0;
      pl.close(x, was && (old || stays), stays ? { ...f, changed: false } : f, name);
      if (kept) continue;
      if (stays) { if (!numbered) pl.unread(x, columnOf('settings', 'value'), written, 'it has no unit', 'It stays as it is.'); continue; }
      const text = unit ? `${written.trim()} ${unit}` : written;
      if (!old) b = { ...b, settings: [...b.settings, [label, text]] };
      b = withSetting(b, old?.[0] ?? label, text);
      if (bare && !unit) { b = { ...b, bitRate: undefined }; open.push({ x, text }); } else given.set(old?.[0] ?? label, text);
    }
    if (!r) return told();
    // The number and the text of a speed are one thing. Where the file changes only one of them, that one holds.
    for (const [key, label, read, write] of [['bitRate', rate, parseBitRate, rateText], ['loadLimitPct', 'Load limit', parsePercent, (n: number) => `${n}%`]] as const) {
      const got = r.cells.get(key);
      let n = got && 'value' in got ? (got.value as number) : undefined;
      if (key === 'bitRate' && got && 'bad' in got && got.bad === 'it has no unit') {
        const text = label === undefined ? undefined : given.get(label);
        // The sheet Bus settings says it with its unit.
        if (text !== undefined && read(text) !== undefined) continue;
        // A baud rate is a number of its own, such as 300.
        const unit = label === 'Baud rate' ? 'bit/s' : pl.speedUnit(r, b.name, got.text);
        const speed = UNITS.speed.find((u) => u.value === unit)?.read(Number(got.text.trim()));
        if (speed !== undefined && speed > 0) n = speed;
      }
      if (n === undefined) { if (got && 'bad' in got) pl.unread(r, columnOf('buses', key), got.text, got.bad, was?.[key] === undefined ? 'It is not set.' : 'It stays as it is.'); continue; }
      const text = label === undefined ? undefined : given.get(label);
      const says = text === undefined ? undefined : read(text);
      if (says !== undefined && says !== n) {
        if (n === was?.[key]) continue;
        pl.notes.push({ what: 'Numbers that disagree', place: `${r.place}, ${columnOf('buses', key).heading}`, text: `${b.name} has ${n} here and ${text} on the sheet Bus settings. The setting is taken.` });
        continue;
      }
      if (b[key] === n) continue;
      if (was) r.details.push({ text: `${columnOf('buses', key).heading}: ${was[key] ?? 'nothing'} → ${n}` });
      if (label !== undefined) { if (!b.settings.some(([l]) => l === label)) b = { ...b, settings: [...b.settings, [label, '']] }; b = withSetting(b, label, write(n)); }
      b = { ...b, [key]: n };
    }
    return told();
  };

  for (const r of recs) {
    const t = pl.table<Bus>(pl.q.buses, (b) => b.id, (b) => b.name);
    const name = pl.text(r, 'name');
    const skip = (why: string) => texts.take(name, pl.text(r, 'id')).forEach((x) => pl.out(x, pl.nameIn(x), why));
    const it = pl.identify(r, 'bus', t);
    if (!it) { skip('Its bus is left out or waits for a decision.'); continue; }
    const wrong = it.was ? undefined : withProtocol(pl, r) ?? nameTextProblem(name ?? '', 'buses');
    if (wrong) { pl.out(r, name ?? '', wrong, it.id); skip('Its bus is left out.'); continue; }
    if (it.was) { withProtocol(pl, r); if (!renamed(pl, r, 'buses', it.id, it.was.name)) { skip('Its bus is left out or waits for a decision.'); continue; } }
    const was = it.was && pl.q.buses.find((b) => b.id === it.id);
    const protocol = pl.text(r, 'protocol') ?? '';
    const look = valueOf(defaultsOf(protocol));
    const wires = carriesChannels({ protocol }) || carriesLevels({ protocol });
    const start: Bus = was ?? { name: name!, id: it.id, protocol, kind: '', settings: [], color: look?.color ?? (carriesLevels({ protocol }) ? '#d7a6f5' : '#c9b79c'), fill: look?.fill ?? '#1f2126', diagram: wires ? { kind: 'link', route: 'straight' } : diagramFor(pl.q) };
    const f = pl.fill(r, was, start, (c) => !['name', 'bitRate', 'loadLimitPct', 'kind'].includes(c.key));
    if (f.missing.length) { pl.close(r, was, f, name ?? '', it.id); skip('Its bus is left out.'); continue; }
    let next = settings(f.next, was, texts.take(name, was?.name, it.id), r);
    const made = kindText(next);
    const kind = pl.text(r, 'kind');
    // One line that somebody wrote is kept. One that was made from the settings goes with them.
    next = { ...next, kind: kind !== undefined && !(kind === was?.kind && was.kind === kindText(was)) ? kind : was && was.kind !== kindText(was) ? was.kind : made };
    if (was && kind !== undefined && next.kind !== was.kind) r.details.push({ text: `In short: ${was.kind} → ${next.kind}` });
    pl.q = { ...pl.q, buses: was ? pl.q.buses.map((b) => (b === was ? next : b)) : [...pl.q.buses, next] };
    pl.close(r, was, { changed: !same(was, next) || (!!it.was && it.was.name !== next.name), missing: [] }, next.name, it.id);
    seen.add(it.id);
    kindOf.set(it.id, next);
  }
  for (const [, rows] of texts.left()) {
    const hit = pl.find('bus', pl.text(rows[0], 'bus') ?? '');
    if ('problem' in hit) { rows.forEach((x) => pl.out(x, pl.nameIn(x), hit.problem)); continue; }
    const was = busByName(pl.q, hit.is)!;
    const next = settings(was, was, rows, undefined);
    pl.q = { ...pl.q, buses: pl.q.buses.map((b) => (b === was ? next : b)) };
  }
  pl.q = settled(pl.q);
  pl.stays('buses', pl.base.buses.filter((b) => !seen.has(b.id)).map((b) => b.name));
}

// ---------------------------------------------------------------------------

/** Free places on the connectivity diagram, in rows under everything there is. */
function places(p: Project): () => Device['diagram'] {
  const under = Math.max(144, ...p.devices.map((d) => d.diagram.y + CARD_H), ...p.buses.flatMap((b) => (b.diagram.kind === 'link' ? [] : [b.diagram.y + 40]))) + 72;
  let n = -1;
  return () => { n++; return { x: 160 + (n % 6) * (CARD_W + 80), y: under + Math.floor(n / 6) * (CARD_H + 72) }; };
}

export function lrus(pl: Planner) {
  const recs = pl.recs('lrus', (x) => idKey(x, pl));
  const seen = new Set<string>();
  const tableOf = () => pl.table<Device>(pl.q.devices, (d) => d.uid ?? d.id, (d) => d.id);
  let t = tableOf();
  const place = places(pl.q);
  const methods = new Set(samplingMethods(pl.q).map((m) => m.id));
  for (const r of recs) {
    const name = pl.text(r, 'name');
    const it = pl.identify(r, 'lru', t);
    if (!it) continue;
    const wrong = it.was ? undefined : nameTextProblem(name ?? '', 'devices');
    if (wrong) { pl.out(r, name ?? '', wrong, it.id); continue; }
    if (it.was && name !== it.was.id) {
      pl.q = { ...pl.q, devices: [...t.all.values()] };
      if (!renamed(pl, r, 'devices', it.id, it.was.id)) continue;
      t = tableOf();
    }
    const was = it.was && t.all.get(it.id);
    const method = pl.text(r, 'sampling.method');
    if (method !== undefined && !methods.has(method)) r.cells = new Map(r.cells).set('sampling.method', { bad: `the project knows no such method. It knows ${list([...methods])}`, text: method });
    const f = pl.fill(r, was, was ?? ({ id: name!, uid: it.id, title: '', ports: [], diagram: { x: 0, y: 0 } } as Device), (c) => c.key !== 'name');
    // Nobody has said how it samples, so a rate alone has nothing to belong to.
    if (f.next.sampling && !f.next.sampling.method) { pl.unread(r, columnOf('lrus', 'sampling.rateHz'), String(f.next.sampling.rateHz), 'it needs a sampling method beside it', 'It is not set.'); f.next = put(f.next, 'sampling', undefined); }
    if (f.next.redundancy && !(f.next.redundancy.group && f.next.redundancy.channel)) { pl.notes.push({ what: 'Redundancy groups that are not taken', place: r.place, text: `${name ?? it.id}: a group and a channel are needed together.` }); f.next = put(f.next, 'redundancy', was?.redundancy); }
    if (f.next.title === undefined) f.next.title = '';
    if (!was) f.next.diagram = place();
    if (!pl.close(r, was, { ...f, changed: f.changed || (!!it.was && it.was.id !== f.next.id) }, f.next.id, it.id)) continue;
    pl.enter(t, it.id, f.next.id, f.next);
    seen.add(it.id);
  }
  // An LRU that is new under a name in other case would not be told apart by those who read it.
  pl.q = settled({ ...pl.q, devices: [...t.all.values()] });
  pl.stays('lrus', pl.base.devices.filter((d) => !seen.has(d.uid ?? d.id)).map((d) => d.id));
}

export function ports(pl: Planner) {
  if (!pl.has('ports')) return;
  const all = new Map(pl.q.devices.map((d) => [d.id, d]));
  for (const r of pl.recs('ports', (x) => { const [a, b] = [pl.text(x, 'lru'), pl.text(x, 'name')]; return a && b ? `${plainName(a)}|${b.toLowerCase()}` : undefined; })) {
    const shown = pl.nameIn(r);
    const [hit, name] = [pl.find('lru', pl.text(r, 'lru') ?? ''), pl.text(r, 'name')];
    if ('problem' in hit) { pl.out(r, shown, hit.problem); continue; }
    if (!name) { pl.out(r, shown, 'Port is missing.'); continue; }
    const d = all.get(hit.is)!;
    const was = d.ports.find((x) => x.name.toLowerCase() === name.toLowerCase());
    const f = pl.fill(r, was, was ?? ({ name, bus: '' } as Port), (c) => c.key !== 'name');
    if (f.next.bus === undefined) f.next.bus = '';
    const id = pl.text(r, 'id');
    if (id !== undefined && id !== was?.id) {
      if (!was && /^P\d{1,9}$/.test(id) && !d.ports.some((x) => x.id === id)) f.next = { ...f.next, id };
      else r.details.push({ text: `${id} is not its ID in this project. The port keeps the one it has here.` });
    }
    if (!pl.close(r, was, f, `${d.id} ${was?.name ?? name}`)) continue;
    all.set(d.id, { ...d, ports: was ? d.ports.map((x) => (x === was ? f.next : x)) : [...d.ports, f.next] });
  }
  pl.q = { ...pl.q, devices: [...all.values()] };
}

// ---------------------------------------------------------------------------

export function messages(pl: Planner) {
  const t = pl.table<Message>(pl.q.messages as Message[], (m) => m.id, (m) => m.name);
  const had = new Set(t.all.keys());
  const seen = new Set<string>();
  const shared = new Published(pl);
  for (const r of pl.recs('messages', (x) => idKey(x, pl))) {
    const it = shared.identify(r, t);
    if (!it) continue;
    const { id, was } = it;
    if (shared.has(r, id)) { if (shared.row(r, id, t)) seen.add(id); continue; }
    const name = pl.text(r, 'name');
    if (was && name && plainName(name) !== plainName(was.name)) {
      const choice = pl.ask(r, 'name', `${id} is ${was.name} in the project and ${name} in the file`, [{ value: 'rename', label: 'Rename it to that of the file' }, { value: 'keep', label: 'Keep the name of the project' }, OMIT]);
      if (!choice || choice === 'omit') { pl.waiting(r, choice, name, id); continue; }
      const taken = t.named.get(plainName(name));
      if (choice === 'rename' && taken?.some((x) => x !== id)) { pl.out(r, name, `${name} is the name of ${list(taken)} already.`, id); continue; }
      if (choice === 'keep') { r.cells = new Map(r.cells); r.cells.delete('name'); r.details.push({ text: `The name stays ${was.name}, as decided.` }); pl.call('message', name, id); } else pl.call('message', was.name, id);
    } else if (was) { r.cells = new Map(r.cells); r.cells.delete('name'); }
    const f = pl.fill(r, was, was ?? ({ id, name: '', subsystemId: '', signalIds: [], requirements: [] } as Message));
    if (!pl.close(r, was, f.missing.length ? f : { ...f, changed: shared.own(r, id) || f.changed }, f.next.name, id)) continue;
    pl.enter(t, id, f.next.name, f.next);
    seen.add(id);
  }
  pl.q = editDefinition(pl.q, (m) => t.all.get(m.id) !== m, (m) => t.all.get(m.id)!);
  for (const [id, m] of t.all) if (!had.has(id) && !shared.made.has(id)) pl.q = addDefinition(pl.q, m);
  shared.apply([...seen]);
  pl.stays('messages', pl.base.messages.filter((m) => !seen.has(m.id)).map((m) => m.name));
}

export function members(pl: Planner) {
  if (!pl.has('members')) return;
  const add = new Map<string, string[]>();
  const has = new Map(pl.q.messages.map((m) => [m.id, new Set(m.signalIds)]));
  const old = new Set(pl.base.messages.map((m) => m.id));
  const { why } = heldOf(pl.q);
  for (const r of pl.recs('members', (x) => { const [m, s] = [pl.text(x, 'messageId') ?? pl.text(x, 'message'), pl.text(x, 'signalId') ?? pl.text(x, 'signal')]; return m && s ? `${plainName(m)}|${plainName(s)}` : undefined; })) {
    const shown = pl.nameIn(r);
    const [m, s] = [pl.pick(r, 'message', 'messageId', 'message'), pl.pick(r, 'signal', 'signalId', 'signal')];
    if (!m || !s) { pl.out(r, shown, `It does not say which ${m ? 'signal' : 'message'} it is about.`); continue; }
    const bad = [m, s].find((x) => 'problem' in x) as { problem: string } | undefined;
    if (bad) { pl.out(r, shown, bad.problem); continue; }
    const [mid, sid] = [(m as { is: string }).is, (s as { is: string }).is];
    if (has.get(mid)!.has(sid)) { pl.tell(r, 'same', shown); continue; }
    if (why.has(mid)) { pl.out(r, shown, heldText(why.get(mid)!)); continue; }
    has.get(mid)!.add(sid);
    add.set(mid, [...(add.get(mid) ?? []), sid]);
    pl.tell(r, 'new', shown);
  }
  for (const id of add.keys()) if (old.has(id)) pl.q = explicitMembership(pl.q, id);
  pl.q = editDefinition(pl.q, (m) => add.has(m.id), (m) => ({ ...m, signalIds: [...m.signalIds, ...add.get(m.id)!] }));
}

export function requirements(pl: Planner) {
  if (!pl.has('requirements')) return;
  const next = new Map<string, Requirement[]>();
  const { why } = heldOf(pl.q);
  const find = (text: string) => { const m = pl.find('message', text); const s = pl.find('signal', text); return 'is' in m && 'is' in s ? { problem: `${text} is a message and a signal. Give the ID.` } : 'is' in m ? m : 'is' in s ? s : { problem: `There is no message or signal ${text} in the project, or its row in the file is left out.` }; };
  for (const r of pl.recs('requirements', (x) => { const [a, b] = [pl.text(x, 'of'), pl.text(x, 'id')]; return a && b ? `${plainName(a)}|${b.toLowerCase()}` : undefined; })) {
    const shown = pl.nameIn(r);
    const [hit, id, url] = [find(pl.text(r, 'of') ?? ''), pl.text(r, 'id'), pl.text(r, 'url')];
    if ('problem' in hit) { pl.out(r, shown, hit.problem); continue; }
    if (!id || id.includes(';')) { pl.out(r, shown, id ? 'A requirement ID cannot have a semicolon in it.' : 'Requirement ID is missing.'); continue; }
    if (url !== undefined && !webAddress(url)) r.cells = new Map(r.cells).set('url', { bad: 'it is not a web address that starts with https:// or http://', text: url });
    const now = next.get(hit.is) ?? messageById(pl.q, hit.is)?.requirements ?? signalById(pl.q, hit.is)?.requirements ?? [];
    const was = now.find((x) => x.id.toLowerCase() === id.toLowerCase());
    const f = pl.fill(r, was, was ?? ({ id, title: '' } as Requirement), (c) => c.key !== 'id');
    if (f.next.title === undefined) f.next.title = '';
    if (why.has(hit.is) && (!was || f.changed)) { pl.out(r, shown, heldText(why.get(hit.is)!)); continue; }
    if (pl.close(r, was, f, shown)) next.set(hit.is, was ? now.map((x) => (x === was ? f.next : x)) : [...now, f.next]);
  }
  pl.q = { ...editDefinition(pl.q, (m) => next.has(m.id), (m) => ({ ...m, requirements: next.get(m.id)! })), signals: pl.q.signals.map((s) => (next.has(s.id) ? { ...s, requirements: next.get(s.id)! } : s)) };
}

export function routing(pl: Planner) {
  if (!pl.has('routing')) return;
  const rows = new Map<string, Record<string, Role>>();
  const cells: Record<'P' | 'S' | '', RoleCellId[]> = { P: [], S: [], '': [] };
  const inputs = new Inputs(pl);
  const roleKey = (x: FileRow) => { const [m, d] = [pl.text(x, 'messageId') ?? pl.text(x, 'message'), pl.value<string[]>(x, 'lru')]; return m && d ? `${plainName(m)}|${d.map(plainName).join('|')}` : undefined; };
  for (const r of pl.recs('routing', roleKey)) {
    const shown = pl.nameIn(r);
    const m = pl.pick(r, 'message', 'messageId', 'message');
    const role = pl.value<'P' | 'S'>(r, 'role');
    const devices = (pl.value<string[]>(r, 'lru') ?? []).map((x) => pl.find('lru', x));
    const bad = [m, ...devices].find((x) => x && 'problem' in x) as { problem: string } | undefined;
    if (bad) { pl.out(r, shown, bad.problem); continue; }
    const got = r.cells.get('role');
    if (got && 'bad' in got) pl.unread(r, columnOf('routing', 'role'), got.text, got.bad, 'The row is left out.');
    if (!m || !role || !devices.length) { pl.out(r, shown, `${!m ? 'Message' : !role ? 'Role' : 'LRU'} is missing or cannot be read.`); continue; }
    const id = (m as { is: string }).is;
    const called = messageById(pl.q, id)!.name;
    const alike = pl.q.messages.some((x) => x.id !== id && x.name === called);
    if (!rows.has(id)) rows.set(id, { ...pl.q.roles[id] });
    const row = rows.get(id)!;
    const mine = devices.map((d) => (d as { is: string }).is);
    const others = Object.keys(row).filter((d) => row[d] === 'P' && !mine.includes(d));
    if (role === 'P' && others.length && mine.some((d) => row[d] !== 'P')) {
      const choice = pl.ask(r, 'publisher', `${messageById(pl.q, id)!.name} is published by ${list(others)}, and the file says ${list(mine)}`, [
        { value: 'take', label: 'Take the publisher of the file in its place' }, { value: 'keep', label: 'Keep the publisher there is' }]);
      if (choice !== 'take') { pl.waiting(r, choice, shown); continue; }
      for (const d of others) { row[d] = ''; cells[''].push({ messageId: id, device: d }); r.details.push({ text: `${d} does not publish it any more.` }); }
    }
    const taken = role === 'S' ? inputs.row(r, id, mine) : [];
    const held = taken.flatMap((x) => { const from = inputs.holder(x); return from ? [{ x, from }] : []; });
    if (held.length) {
      const { x, from } = held[0];
      const [lru, had, now] = [pl.q.devices.find((d) => (d.uid ?? d.id) === x.device)!.id, ...[from.messageId, id].map((y) => list(Object.keys(pl.q.roles[y] ?? {}).filter((d) => pl.q.roles[y][d] === 'P')) || y)];
      const choice = pl.ask(r, 'source', `${lru} takes ${pl.text(r, 'input')} from ${had}, and the file says ${now}`, [{ value: 'take', label: 'Take the source of the file in its place' }, { value: 'keep', label: 'Keep the source there is' }]);
      if (choice !== 'take') { pl.waiting(r, choice, `${called} to ${lru}${pl.sender(id)}`); continue; }
      for (const h of held) {
        const name = pl.q.devices.find((d) => (d.uid ?? d.id) === h.x.device)!.id;
        if (!rows.has(h.from.messageId)) rows.set(h.from.messageId, { ...pl.q.roles[h.from.messageId] });
        rows.get(h.from.messageId)![name] = '';
        cells[''].push({ messageId: h.from.messageId, device: name });
        inputs.end(h.from, h.x);
        r.details.push({ text: `${name} does not receive it from ${had} any more. Its variables go along.` });
      }
    }
    inputs.take(taken);
    const changed = mine.filter((d) => row[d] !== role);
    const had = mine.filter((d) => row[d]);
    for (const d of changed) { if (row[d]) r.details.push({ text: `${d}: ${row[d] === 'P' ? 'publishes' : 'receives'} → ${role === 'P' ? 'publishes' : 'receives'}` }); row[d] = role; cells[role].push({ messageId: id, device: d }); if (role === 'S') pl.joining.set(`${id}|${d}`, r); }
    pl.tell(r, !changed.length ? (taken.length ? 'changed' : 'same') : had.length ? 'changed' : 'new', `${called} ${role === 'P' ? 'from' : 'to'} ${list(mine)}${role === 'S' && alike ? pl.sender(id) : ''}`);
  }
  pl.q = subscribe(publish(unsubscribe(pl.q, cells['']), cells.P), cells.S);
  inputs.apply();
}

export function software(pl: Planner) {
  if (!pl.has('software')) return;
  const q = pl.q;
  const d = recordsBehind(q);
  const subscription = new Map(d.subscriptions.map((s) => [`${s.messageId}|${s.device}`, s.id]));
  const uid = new Map(q.devices.map((x) => [x.id, x.uid ?? x.id]));
  // One LRU can have several for one signal: a variable for each path.
  const all = [...q.mappings];
  const at = new Map<string, number[]>();
  const place = (m: SoftwareMapping, i: number) => { const key = `${m.device}|${m.signalId}`; const so = at.get(key); if (so) so.push(i); else at.set(key, [i]); };
  all.forEach(place);
  const where = new Map(q.mappings.map((m, i) => [m, i]));
  const onPaths = placeRecords(q, signalVariables(q)).on;
  let waiting = 0;
  for (const r of pl.recs('software', (x) => { const [l, s] = [pl.text(x, 'lru'), pl.text(x, 'signalId') ?? pl.text(x, 'signal')]; return l && s ? `${plainName(l)}|${plainName(s)}|${pl.text(x, 'sourceId') ?? ''}|${pl.text(x, 'frameId') ?? ''}|${pl.text(x, 'port') ?? ''}` : undefined; })) {
    const shown = pl.nameIn(r);
    const [l, s] = [pl.find('lru', pl.text(r, 'lru') ?? ''), pl.pick(r, 'signal', 'signalId', 'signal') ?? { problem: 'It does not say which signal it is about.' }];
    if ('problem' in l) { pl.out(r, shown, l.problem); continue; }
    if ('problem' in s) { pl.out(r, shown, s.problem); continue; }
    const mine = (at.get(`${l.is}|${s.is}`) ?? []).map((i) => ({ i, m: all[i] }));
    const from = pl.text(r, 'sourceId');
    let source: string | undefined;
    /** The LRU takes the signal from another now, and the variable stays with the one it was for. */
    let stays = false;
    if (from !== undefined) {
      // What is left of a source that is gone is written with the ID it had.
      const gone = from.startsWith('ICD-SUB-');
      const m = gone ? { is: from } : pl.find('message', from);
      if ('problem' in m) { pl.out(r, shown, m.problem); continue; }
      source = gone ? from : subscription.get(`${m.is}|${uid.get(l.is)}`);
      const instead = source === undefined && !gone ? pl.instead.get(`${m.is}|${uid.get(l.is)}`) : undefined;
      // The row is of the time before the other source, and its variable stays with that. The file can have a row for the other source as well, which then says it.
      if (instead !== undefined) {
        source = subscriptionId(m.is, uid.get(l.is)!);
        stays = true;
        const now = pl.sender(instead).replace(', from ', '') || instead;
        if (pl.all('software').some((x) => x !== r && pl.text(x, 'sourceId') === instead && plainName(pl.text(x, 'lru') ?? '') === plainName(l.is) && (pl.text(x, 'signalId') === s.is || plainName(pl.text(x, 'signal') ?? '') === plainName(pl.text(r, 'signal') ?? '')))) { pl.out(r, shown, `${l.is} takes it from ${now} now, and the file has a row for that.`); continue; }
        r.details.push({ text: `${l.is} takes it from ${now} now. The variable stays with the source it was for, and is set aside.` });
      }
      if (source === undefined) { pl.out(r, shown, `${l.is} does not receive ${from}, so it cannot be the source of a variable.`); continue; }
    }

    let frame = pl.text(r, 'frameId');
    const port = pl.text(r, 'port');
    const marked = frame === NOT_ASSIGNED;
    // A frame or channel that the file made gets the ID it has in the project.
    if (frame !== undefined && !marked) for (const ref of ['frame', 'channel'] as const) { const found = pl.find(ref, frame); if ('is' in found) { frame = found.is; break; } }
    const values = pathsOfLru(q, l.is).filter((x) => x.value.signal.id === s.is && (from === undefined || x.value.subscription === source));
    const ofSource = (m: SoftwareMapping) => from === undefined || m.subscriptionId === source;
    /** Whether the row has nothing to say that the record does not. */
    const says = (m: SoftwareMapping) => (['variable', 'type', 'unit', 'requirement', 'simulation'] as const).every((k) => { const x = pl.text(r, k); return x === undefined || x === m[k]; });
    let old: (typeof mine)[number] | undefined;
    let path: SignalPath | undefined;
    /** A name that is on no path, and stays as it is. */
    let waits: string | undefined;
    /** Where a name is that goes on no path of the design. */
    let noPath: NoPath | undefined;
    const sameSource = (m: SoftwareMapping) => (from === undefined ? m.subscriptionId === undefined : m.subscriptionId === source);
    if (marked) {
      const open = mine.filter(({ m }) => m.frameId === undefined && sameSource(m));
      old = open.find((x) => x.m.unassigned) ?? open[0];
      if (old?.m.unassigned) waits = 'is not assigned';
      else noPath = { unassigned: true };
    } else if (frame !== undefined) {
      const paths = values.flatMap((x) => x.paths);
      const fit = paths.filter((x) => x.frameId === frame && (port === undefined || x.port === port || x.portName === port));
      if (fit.length > 1) { pl.out(r, shown, `Several paths of it are in the frame ${frame}. Say which: ${fit.map(pathForFile).join(' or ')}.`); continue; }
      [path] = fit;
      if (path) {
        const had = onPaths.get(path.key)?.[0];
        old = had && { i: where.get(had)!, m: all[where.get(had)!] };
      } else {
        old = mine.find(({ m }) => m.frameId === frame && m.port === port && ofSource(m));
        if (old) waits = 'is set aside';
        // A name whose path is gone, as the sheet of another copy of the project has it.
        else if (!stays && /^ICD-PHY-\d+-[FA]\d+$/.test(frame) && (source === undefined) === (port === undefined)) {
          noPath = { frameId: frame, ...(port === undefined ? {} : { port }) };
          r.details.push({ text: `${l.is} has no path in ${frame}${port ? ` at ${port}` : ''}, so the variable is set aside.` });
        } else if (!stays) { pl.out(r, shown, `${l.is} has no path of it in the frame ${frame}${port ? ` at the port ${port}` : ''}.${paths.length ? ` Its paths: ${paths.map(pathForFile).join(' or ')}.` : ''}`); continue; }
      }
    } else {
      const bare = mine.filter(({ m }) => m.frameId === undefined && sameSource(m));
      if (bare.length === 1 && says(bare[0].m)) { [old] = bare; waits = 'is not assigned'; }
      else if (stays) old = mine.find((x) => x.m.subscriptionId === source) ?? mine.find((x) => x.m.subscriptionId === undefined && x.m.frameId === undefined && x.m.variable === pl.text(r, 'variable'));
      else {
        const found = onlyPath(q, values);
        if (found.path) {
          path = found.path;
          const had = onPaths.get(path.key)?.[0];
          old = had ? { i: where.get(had)!, m: all[where.get(had)!] } : undefined;
        } else {
          if (from === undefined && !bare.length && mine.length > 1 && new Set(mine.map((x) => x.m.subscriptionId)).size === mine.length) { pl.out(r, shown, `${l.is} has ${mine.length} variables for it, one for each source. Give the Source message ID.`); continue; }
          if (bare.length === 1) { [old] = bare; waits = 'is not assigned'; }
          else if (!found.choices.length && !q.mappings.some((m) => m.device === l.is && m.signalId === s.is)) {
            noPath = { unassigned: true };
            waiting++;
            r.details.push({ text: 'No frame carries it there, so the variable is taken as not assigned.' });
          } else {
            pl.out(r, shown, found.choices.length
              ? `${l.is} has several paths for it, and the row does not say which: ${found.choices.join(' or ')}. Give the Frame ID and the Port.`
              : `${l.is} has no path for it: no frame carries it there.`);
            continue;
          }
        }
      }
    }

    const f = pl.fill(r, old?.m, old?.m ?? ({ device: l.is, signalId: s.is, variable: '', type: '', requirement: '' } as SoftwareMapping));
    for (const k of ['variable', 'type', 'requirement'] as const) f.next[k] ??= '';
    if (waits && f.changed) { pl.out(r, shown, `Its variable ${waits}, and a file leaves it as it is. Assign, move or remove it on Signal bindings.`); continue; }
    const moved = stays && source !== old?.m.subscriptionId;
    if (moved) f.next = { ...f.next, subscriptionId: source };
    else if (noPath) f.next = { ...f.next, ...(source === undefined ? {} : { subscriptionId: source }), ...noPath };
    // A record that changes, and a new one, says its path.
    else if (path && (!old || f.changed)) {
      const { unassigned: _, ...rest } = f.next;
      f.next = { ...rest, ...(path.subscriptionId === undefined ? {} : { subscriptionId: path.subscriptionId }), frameId: path.frameId, ...(path.port === undefined ? {} : { port: path.port }) };
    }
    if (old && moved) r.details.push({ text: `It is for ${pl.text(r, 'source') ?? from} from now on.` });
    if (!pl.close(r, old?.m, { ...f, changed: f.changed || moved || !!(old && noPath) }, from === undefined ? shown : `${shown} from ${pl.text(r, 'source') ?? from}`)) continue;
    if (old) all[old.i] = f.next; else { all.push(f.next); place(f.next, all.length - 1); }
  }
  if (waiting) pl.notes.push({ what: 'Names that are not assigned', place: sheetOf('software').name, text: notAssignedNote(waiting) });
  pl.q = givenPortIds(q, { ...pl.q, mappings: all });
}
