import { recordsBehind } from '../../../storage/records';
import type { Frame, Requirement } from '../../model/types';
import { same } from '../diff';
import { revisionSum } from '../instances/edit';
import type { DefinitionRevision, Encoding, InterfaceRevision, RevisionHead } from '../instances/types';
import { plainName } from '../newSignal';
import { webAddress } from '../requirementLinks';
import { list } from '../routing';
import { columnOf, sheetOf, type Ref, type SheetKey } from './columns';
import { revisionName } from './held';
import type { FileRow } from './mapping';
import { codeCells, layoutWith, type FieldRow } from './planPhysical';
import { drawn } from './planInstalled';
import { formed, type Planner, type Rec } from './planner';

/**
 * What the rows about message definitions and interfaces do. A released revision is never changed: rows that differ from
 * it are left out. One that the project does not have comes in as released only when it is what its checksum was made
 * for, so that nothing is called released that nobody released.
 */

interface Work<R> {
  /** ID of the definition or the interface. */
  owner: string;
  was?: R;
  now: R;
  /** Its own row, which is told of once everything in it is known. */
  row?: { r: Rec; changed: boolean };
  /** It comes from a workbench, so it is taken as it stands in the file, with nothing filled in. */
  exact: boolean;
}

const labelled = (r: { name: string; label: string }) => plainName(`${r.name} ${r.label}`);
const RELEASED = (r: { name: string; label: string }) => `${r.name} ${r.label} is released, so it is not changed. To change it, make a new revision: a row of its own on the sheet ${'outputs' in r ? 'Interfaces' : 'Message definitions'}.`;
/** The parts of a revision that have rows of their own say nothing about a new one. */
const speaksOf = (pl: Planner, sheets: SheetKey[], names: (string | undefined)[]) => { const wanted = new Set(names.flatMap((x) => (x ? [plainName(x)] : []))); return sheets.some((s) => pl.all(s).some((r) => wanted.has(plainName(pl.text(r, 'revision') ?? '')))); };

/** The revisions of all definitions, or of all interfaces, while their rows are gone through. */
class Revisions<R extends (DefinitionRevision | InterfaceRevision)> {
  readonly all = new Map<string, Work<R>>();
  private readonly alias = new Map<string, string>();
  constructor(private readonly pl: Planner, private readonly sheet: 'definitions' | 'interfaces', private readonly parts: SheetKey[], owners: { id: string; revisions: R[] }[], private readonly empty: Omit<R, keyof RevisionHead>) {
    for (const x of owners) for (const r of x.revisions) this.all.set(r.id, { owner: x.id, was: r, now: r, exact: false });
  }
  private get ref(): [Ref, Ref] { return this.sheet === 'definitions' ? ['definition', 'revision'] : ['interface', 'interfaceRevision']; }

  /** By ID, by what the file calls it, or by its name and label. */
  find(text: string): Work<R> | { problem: string } {
    const known = this.all.get(this.alias.get(text) ?? text);
    if (known) return known;
    const hits = [...this.all.values()].filter((w) => labelled(w.now) === plainName(text));
    if (hits.length === 1) return hits[0];
    return { problem: hits.length ? `More than one revision is called ${text} (${list(hits.map((w) => w.now.id))}). Give the ID.` : `There is no revision ${text} in the project, or its row in the file is left out.` };
  }
  of(r: FileRow) { return this.find(this.pl.text(r, 'revision') ?? ''); }

  private ownerOf(r: Rec, name: string): string {
    const { pl } = this;
    const [ref] = this.ref;
    const text = pl.text(r, 'owner');
    const owners = new Set([...this.all.values()].map((w) => w.owner));
    const known = text === undefined ? undefined : this.alias.get(`#${text}`) ?? (owners.has(text) ? text : undefined);
    if (known) return known;
    const named = new Set([...this.all.values()].filter((w) => plainName(w.now.name) === plainName(name)).map((w) => w.owner));
    if (text === undefined && named.size === 1) { const [id] = named; r.details.push({ text: `Matched by name to ${id}.` }); return id; }
    const id = formed(ref, text) && !pl.used.has(text) ? text : pl.fresh(ref);
    pl.used.add(id);
    if (text !== undefined && text !== id) { this.alias.set(`#${text}`, id); r.details.push({ text: `${text} is ${id} in the project.` }); }
    return id;
  }

  heads() {
    const { pl, sheet } = this;
    const key = (x: FileRow) => { const id = pl.text(x, 'id'); const [o, n, l] = ['owner', 'name', 'label'].map((k) => pl.text(x, k)); return id ? `#${id}` : l && (o || n) ? `${plainName(o ?? n!)}|${plainName(l)}` : undefined; };
    for (const r of pl.recs(sheet, key)) {
      const [given, label, name] = ['id', 'label', 'name'].map((k) => pl.text(r, k));
      const shown = [name, label].filter(Boolean).join(' ') || given || '';
      const mine = given !== undefined ? this.all.get(given) : undefined;
      const like = given === undefined && name && label ? this.find(pl.text(r, 'owner') === undefined ? `${name} ${label}` : [...this.all.values()].find((w) => w.owner === pl.text(r, 'owner') && plainName(w.now.label) === plainName(label))?.now.id ?? '') : undefined;
      const work = mine ?? (like && 'now' in like ? like : undefined);
      if (work) {
        const twin = label && [...this.all.values()].find((w) => w !== work && w.owner === work.owner && plainName(w.now.label) === plainName(label));
        if (twin) { pl.out(r, shown, `${twin.now.id} is called ${label} already.`, work.now.id); continue; }
        const f = pl.fill(r, work.now, work.now);
        const based = pl.text(r, 'basedOn');
        if (based !== undefined && based !== work.now.basedOn) r.details.push({ text: `What it is based on is not changed by an import. It stays ${work.now.basedOn ?? 'nothing'}.` });
        if (work.now.state === 'released' && f.changed) { pl.out(r, shown, RELEASED(work.now), work.now.id); continue; }
        work.now = f.next;
        work.row = { r, changed: f.changed };
        continue;
      }
      if (!name || !label) { pl.out(r, shown, `${list([...(name ? [] : ['Name']), ...(label ? [] : ['Revision'])])} ${name || label ? 'is' : 'are'} missing, and a new ${sheetOf(sheet).row} needs ${name || label ? 'it' : 'them'}.`); continue; }
      const f = pl.fill(r, undefined, { ...structuredClone(this.empty), id: '', label, state: 'working' } as unknown as R);
      if (f.missing.length) { pl.close(r, undefined, f, shown); continue; }
      const owner = this.ownerOf(r, name);
      const twin = [...this.all.values()].find((w) => w.owner === owner && plainName(w.now.label) === plainName(label));
      if (twin) { pl.out(r, shown, `The project has a revision ${label} of it with another ID, ${twin.now.id}. Give this one another label.`, given); continue; }
      const own = !!given?.startsWith(`${owner}-R`) && /^\d{1,9}$/.test(given.slice(owner.length + 2)) && !pl.used.has(given);
      const id = own ? given! : pl.counted((n) => `${owner}-R${n}`);
      pl.used.add(id);
      if (given !== undefined && given !== id) { this.alias.set(given, id); pl.call(this.ref[1], given, id); r.details.push({ text: `${given} is ${id} in the project.` }); }
      let now: R = { ...f.next, id };
      const text = pl.text(r, 'basedOn');
      const base = text === undefined ? undefined : [...this.all.values()].find((w) => w.owner === owner && (w.now.id === (this.alias.get(text) ?? text) || plainName(w.now.label) === plainName(text)));
      if (base) now = { ...now, basedOn: base.now.id };
      else if (text !== undefined) pl.unread(r, columnOf(sheet, 'basedOn'), text, 'it has no such revision', 'It is not set.');
      if (base && !own && !speaksOf(pl, this.parts, [given, `${name} ${label}`])) {
        now = { ...structuredClone(base.now), ...now, ...Object.fromEntries(Object.keys(this.empty).filter((k) => !r.cells.has(k)).map((k) => [k, structuredClone(base.now[k as keyof R])])) };
        delete (now as RevisionHead).released;
        r.details.push({ text: `Its content is copied from ${revisionName(base.now)}, as the file gives none.` });
      }
      this.all.set(id, { owner, now, row: { r, changed: true }, exact: own || pl.text(r, 'checksum') !== undefined });
    }
  }

  /** What becomes of one row of a part. Undefined when nothing of it is taken. */
  put(w: Work<R>, r: Rec, was: unknown, filled: { changed: boolean; missing: string[] }, name: string, id?: string): boolean {
    if (w.now.state === 'released' && (!was || filled.changed)) { this.pl.out(r, name, RELEASED(w.now), id); return false; }
    return this.pl.close(r, was, filled, name, id);
  }

  /** The ID of a part: that of the file where nothing else has or had it. The same one in every revision of its owner. */
  part(w: Work<R>, given: string | undefined, start: string, has: (r: R) => string[], ref: Ref, r: Rec): string {
    const { pl } = this;
    const own = [...this.all.values()].filter((x) => x.owner === w.owner).flatMap((x) => has(x.now));
    const known = given === undefined ? undefined : this.alias.get(`${w.owner} ${given}`) ?? (own.includes(given) ? given : undefined);
    if (known) return known;
    const id = given !== undefined && given.startsWith(start) && /^[\w.-]+$/.test(given.slice(start.length)) && !pl.used.has(given) ? given : pl.counted((n) => `${start}${n}`);
    pl.used.add(id);
    if (given !== undefined && given !== id) { this.alias.set(`${w.owner} ${given}`, id); pl.call(ref, given, id); r.details.push({ text: `${given} is ${id} in the project.` }); }
    return id;
  }

  /** Tells of the revisions, says which are released, and puts them into the project. */
  finish(final: (r: R) => boolean) {
    const { pl, sheet } = this;
    for (const w of this.all.values()) {
      if (!w.row) continue;
      const { r } = w.row;
      const name = revisionName(w.now)!;
      const state = r.cells.get('state');
      if (state && 'bad' in state) pl.unread(r, columnOf(sheet, 'state'), state.text, state.bad, `It is ${w.now.state}.`);
      const says = pl.value<string>(r, 'state');
      if (w.now.state === 'released' && says === 'working') r.details.push({ text: 'It is released in the project, and stays so.' });
      if (w.was?.state === 'working' && says === 'released') {
        // To release is what a person does, in the workbench.
        const text = `stays working: release it on ${sheet === 'definitions' ? 'Messages, at its message definition' : 'Devices, under Interfaces'}, with your name`;
        r.details.push({ text: `The file has it as released. It ${text}.` });
        pl.notes.push({ what: 'Revisions that stay working', place: r.place, text: `${name} ${text}.` });
      } else if (w.now.state === 'working' && says === 'released') {
        const [checksum, by, date] = [pl.text(r, 'checksum'), pl.text(r, 'releasedBy') ?? '', pl.text(r, 'releasedOn') ?? ''];
        // A cell cannot tell a text that is empty from one that is not there.
        const forms = [w.now, { ...w.now, description: '' }] as R[];
        const is = checksum === undefined || !final(w.now) ? undefined : forms.find((x) => revisionSum(x) === checksum);
        if (is) { w.now = { ...is, state: 'released', released: { by, date, checksum: checksum! } }; pl.released.push({ name, by }); }
        else pl.notes.push({ what: 'Revisions that are not taken as released', place: r.place, text: `${name}: ${checksum === undefined ? 'the file has no checksum for it' : !final(w.now) ? 'a message definition that it names is not released' : 'its content is not what the checksum was made for'}. It is added as a working revision. Compare it and release it in the workbench.` });
      }
      pl.tell(r, !w.was ? 'new' : w.row.changed ? 'changed' : 'same', name, w.now.id);
    }
    const done = [...this.all.values()].filter((w) => w.now !== w.was && !same(w.now, w.was));
    if (done.length) {
      pl.change((next) => {
        const owners = (sheet === 'definitions' ? next.definitions : next.interfaces) as unknown as { id: string; revisions: R[] }[];
        for (const { owner, was, now } of done) {
          const x = owners.find((y) => y.id === owner);
          if (!x) owners.push({ id: owner, revisions: [now] });
          else if (was) x.revisions = x.revisions.map((y) => (y.id === was.id ? now : y));
          else x.revisions.push(now);
        }
      });
    }
    pl.stays(sheet, [...this.all.values()].filter((w) => w.was && !w.row).map((w) => revisionName(w.now)!));
  }
}

// ---------------------------------------------------------------------------

const encodingIds = (r: DefinitionRevision) => r.encodings.map((e) => e.id);
const frameIds = (r: DefinitionRevision) => r.encodings.flatMap((e) => e.frames.map((f) => f.id));

export function definitions(pl: Planner) {
  const parts: SheetKey[] = ['definitionSignals', 'definitionRequirements', 'definitionFrames', 'definitionFields'];
  if (!(['definitions', ...parts] as SheetKey[]).some((s) => pl.has(s))) return;
  // A definition that only one message has is that message, and is on the sheets for messages.
  const all = new Revisions<DefinitionRevision>(pl, 'definitions', parts, recordsBehind(pl.q).definitions, { name: '', subsystemId: '', signalIds: [], requirements: [], encodings: [] });
  all.heads();
  const keyed = (...keys: string[]) => (x: FileRow) => { const w = all.of(x); const k = keys.map((y) => plainName(pl.text(x, y) ?? '')); return 'problem' in w || k.every((y) => !y) ? undefined : `${w.now.id}|${k.join('|')}`; };

  for (const r of pl.recs('definitionSignals', (x) => { const w = all.of(x); const s = pl.text(x, 'signalId') ?? pl.text(x, 'signal'); return 'problem' in w || !s ? undefined : `${w.now.id}|${plainName(s)}`; })) {
    const shown = pl.nameIn(r);
    const [w, s] = [all.of(r), pl.pick(r, 'signal', 'signalId', 'signal') ?? { problem: 'It does not say which signal it is about.' }];
    if ('problem' in w) { pl.out(r, shown, w.problem); continue; }
    if ('problem' in s) { pl.out(r, shown, s.problem); continue; }
    const was = w.now.signalIds.includes(s.is) || undefined;
    if (all.put(w, r, was, { changed: false, missing: [] }, shown) && !was) w.now = { ...w.now, signalIds: [...w.now.signalIds, s.is] };
  }

  for (const r of pl.recs('definitionRequirements', keyed('id'))) {
    const shown = pl.nameIn(r);
    const [w, id, url] = [all.of(r), pl.text(r, 'id'), pl.text(r, 'url')];
    if ('problem' in w) { pl.out(r, shown, w.problem); continue; }
    if (!id || id.includes(';')) { pl.out(r, shown, id ? 'A requirement ID cannot have a semicolon in it.' : 'Requirement ID is missing.'); continue; }
    if (url !== undefined && !webAddress(url)) r.cells = new Map(r.cells).set('url', { bad: 'it is not a web address that starts with https:// or http://', text: url });
    const was = w.now.requirements.find((x) => x.id.toLowerCase() === id.toLowerCase());
    const f = pl.fill(r, was, was ?? ({ id, title: '' } as Requirement), (c) => c.key !== 'id');
    f.next.title ??= '';
    if (all.put(w, r, was, f, shown)) w.now = { ...w.now, requirements: was ? w.now.requirements.map((x) => (x === was ? f.next : x)) : [...w.now.requirements, f.next] };
  }

  const called = new Set<string>();
  for (const r of pl.recs('definitionFrames', (x) => (pl.text(x, 'id') ? keyed('id')(x) : keyed('encoding', 'encodingName', 'address', 'label')(x)))) {
    const shown = pl.nameIn(r);
    const w = all.of(r);
    if ('problem' in w) { pl.out(r, shown, w.problem); continue; }
    const [encodingText, title, given] = [pl.text(r, 'encoding'), pl.text(r, 'encodingName'), pl.text(r, 'id')];
    const one = w.now.encodings.length === 1 ? w.now.encodings[0] : undefined;
    const holder = given === undefined ? undefined : w.now.encodings.find((e) => e.frames.some((f) => f.id === given));
    // Its ID only when the row adds something to a revision that can change.
    const free = w.now.state !== 'released';
    const encodingId = encodingText === undefined ? undefined : free ? all.part(w, encodingText, `${w.owner}-E`, encodingIds, 'encoding', r) : encodingText;
    const old: Encoding | undefined = encodingId !== undefined ? w.now.encodings.find((e) => e.id === encodingId) : holder ?? (title === undefined ? one : w.now.encodings.find((e) => plainName(e.name ?? '') === plainName(title)) ?? (one && one.name === undefined ? one : undefined));
    if (!old && !free) { pl.out(r, shown, RELEASED(w.now)); continue; }
    let encoding: Encoding = old ?? { id: encodingId ?? all.part(w, undefined, `${w.owner}-E`, encodingIds, 'encoding', r), frames: [] };
    const spoken = `${w.now.id} ${encoding.id}`;
    const renamed = title !== undefined && title !== encoding.name && !called.has(spoken);
    if (title !== undefined && title !== encoding.name && !renamed) pl.unread(r, columnOf('definitionFrames', 'encodingName'), title, `another row calls ${encoding.id} ${encoding.name}`, 'The first one holds.');
    if (renamed) { if (old) r.details.push({ text: `Encoding: ${old.name ?? 'nothing'} → ${title}` }); encoding = { ...encoding, name: title }; }
    called.add(spoken);
    const save = (e: Encoding) => { w.now = { ...w.now, encodings: old ? w.now.encodings.map((x) => (x === old ? e : x)) : [...w.now.encodings, e] }; };
    const says = given !== undefined || sheetOf('definitionFrames').columns.some((c) => c.path && r.cells.has(c.key));
    if (!says) { if (all.put(w, r, old, { changed: renamed, missing: [] }, title ?? encoding.id, encoding.id)) save(encoding); continue; }

    const [address, label] = [pl.text(r, 'address'), pl.text(r, 'label')];
    const like = encoding.frames.filter((f) => (address === undefined || f.address === address) && (label === undefined || f.label === label));
    const id = given === undefined ? (like.length === 1 ? like[0].id : undefined) : free ? all.part(w, given, `${encoding.id}-F`, frameIds, 'sharedFrame', r) : given;
    const was = encoding.frames.find((f) => f.id === id);
    if (!was && !free) { pl.out(r, shown, RELEASED(w.now), given); continue; }
    if (!was && id !== undefined && frameIds(w.now).includes(id)) { pl.out(r, shown, `${id} is in another encoding of this revision.`); continue; }
    const start = was ?? ({ id: id ?? all.part(w, undefined, `${encoding.id}-F`, frameIds, 'sharedFrame', r) } as Frame);
    const name = `${revisionName(w.now)}${encoding.name ? `, ${encoding.name}` : ''}${address ? `, ${address}` : ''}`;
    const f = pl.fill(r, was, start, (c) => !c.path?.startsWith('layout.'));
    const whole = drawn(pl, r, was ?? {}, codeCells(pl, r, was, f.next, name), name, w.exact);
    if (!all.put(w, r, was, { changed: f.changed || whole.changed || renamed, missing: f.missing }, name, start.id)) continue;
    save({ ...encoding, frames: was ? encoding.frames.map((x) => (x === was ? whole.next : x)) : [...encoding.frames, whole.next] });
  }

  const groups = new Map<string, { w: Work<DefinitionRevision>; frame: string; rows: FieldRow[] }>();
  const fieldKey = (x: FileRow) => { const w = all.of(x); const start = pl.value<number>(x, 'start'); return 'problem' in w || start === undefined ? undefined : [w.now.id, pl.text(x, 'frame') ?? '', start, plainName(pl.text(x, 'signalId') ?? pl.text(x, 'signal') ?? pl.text(x, 'name') ?? ''), pl.text(x, 'code.name') ?? ''].join('|'); };
  for (const r of pl.recs('definitionFields', fieldKey)) {
    const shown = pl.nameIn(r);
    const w = all.of(r);
    if ('problem' in w) { pl.out(r, shown, w.problem); continue; }
    const text = pl.text(r, 'frame');
    const frames = w.now.encodings.flatMap((e) => e.frames);
    const hit = text === undefined ? undefined : pl.find('sharedFrame', text);
    const frame = text === undefined ? (frames.length === 1 ? frames[0] : undefined) : frames.find((f) => f.id === text) ?? frames.find((f) => hit && 'is' in hit && f.id === hit.is);
    if (!frame) { pl.out(r, shown, text === undefined ? `${revisionName(w.now)} has ${frames.length} frames. Give the Definition frame ID.` : `${revisionName(w.now)} has no frame ${text}, or its row is left out.`); continue; }
    const [start, len] = [pl.value<number>(r, 'start'), pl.value<number>(r, 'len')];
    for (const [k, v] of [['start', start], ['len', len]] as const) { const got = r.cells.get(k); if (v === undefined && got && 'bad' in got) pl.unread(r, columnOf('definitionFields', k), got.text, got.bad, 'The row is left out.'); }
    if (start === undefined || len === undefined) { pl.out(r, shown, `${start === undefined ? 'Start' : 'Length'} is missing or cannot be read.`, frame.id); continue; }
    if (!frame.layout) { pl.out(r, shown, 'Its frame has no layout: Positions in and Layout length are not given.', frame.id); continue; }
    const key = `${w.now.id}|${frame.id}`;
    const so = groups.get(key) ?? { w, frame: frame.id, rows: [] };
    groups.set(key, so);
    so.rows.push({ rec: r, start: start - frame.layout.origin, len });
  }
  for (const { w, frame, rows } of groups.values()) {
    const f = w.now.encodings.flatMap((e) => e.frames).find((x) => x.id === frame)!;
    const got = layoutWith(pl, f, { name: revisionName(w.now)!, signalIds: w.now.signalIds, sheet: 'Definition signals', within: revisionName(w.now) }, rows, { exact: w.exact, ...(w.now.state === 'released' ? { locked: RELEASED(w.now) } : {}) });
    if (got) w.now = { ...w.now, encodings: w.now.encodings.map((e) => (e.frames.includes(f) ? { ...e, frames: e.frames.map((x) => (x === f ? got : x)) } : e)) };
  }
  all.finish(() => true);
}

// ---------------------------------------------------------------------------

const outputIds = (r: InterfaceRevision) => r.outputs.map((x) => x.id);
const inputIds = (r: InterfaceRevision) => r.inputs.map((x) => x.id);

export function interfaces(pl: Planner) {
  if (!(['interfaces', 'outputs', 'inputs'] as SheetKey[]).some((s) => pl.has(s))) return;
  const all = new Revisions<InterfaceRevision>(pl, 'interfaces', ['outputs', 'inputs'], recordsBehind(pl.q).interfaces, { name: '', typeIds: [], outputs: [], inputs: [] });
  all.heads();
  for (const w of all.all.values()) if (!w.now.typeIds) w.now = { ...w.now, typeIds: [] };
  /** The rows of one kind of part. `lists` are the values that are lists, which are empty and never absent. */
  const parts = <K extends 'outputs' | 'inputs'>(sheet: K, letter: string, ids: (r: InterfaceRevision) => string[], ref: Ref, by: string, lists: string[]) => {
    type Part = InterfaceRevision[K][number];
    const key = (x: FileRow) => { const w = all.of(x); const k = pl.text(x, 'id') ?? pl.text(x, by); return 'problem' in w || k === undefined ? undefined : `${w.now.id}|${plainName(k)}`; };
    for (const r of pl.recs(sheet, key)) {
      const shown = pl.nameIn(r);
      const w = all.of(r);
      if ('problem' in w) { pl.out(r, shown, w.problem); continue; }
      const xs = w.now[sheet] as Part[];
      const [given, text] = [pl.text(r, 'id'), pl.text(r, by)];
      const wanted = by === 'definition' && text !== undefined ? pl.find('revision', text) : undefined;
      const like = given === undefined && text !== undefined ? xs.filter((x) => plainName(String((x as unknown as Record<string, unknown>)[by])) === plainName(wanted && 'is' in wanted ? wanted.is : text)) : [];
      const free = w.now.state !== 'released';
      const id = given === undefined ? (like.length === 1 ? like[0].id : undefined) : free ? all.part(w, given, `${w.owner}-${letter}`, ids, ref, r) : given;
      const was = xs.find((x) => x.id === id);
      if (!was && !free) { pl.out(r, shown, RELEASED(w.now), given); continue; }
      const f = pl.fill(r, was, was ?? ({ id: '', ...Object.fromEntries(lists.map((k) => [k, []])), required: false } as unknown as Part));
      let next = f.next as Part;
      for (const k of lists) next = { ...next, [k]: (next as unknown as Record<string, unknown>)[k] ?? [] };
      const name = `${w.now.name} ${w.now.label}, ${pl.text(r, by === 'definition' ? 'message' : by) ?? text ?? given ?? ''}`;
      if (!all.put(w, r, was, f, name, was?.id)) continue;
      if (!was) next = { ...next, id: id ?? all.part(w, undefined, `${w.owner}-${letter}`, ids, ref, r) };
      w.now = { ...w.now, [sheet]: was ? xs.map((x) => (x === was ? next : x)) : [...xs, next] };
    }
  };
  parts('outputs', 'O', outputIds, 'output', 'definition', ['ports', 'encodings', 'configurable']);
  parts('inputs', 'I', inputIds, 'input', 'name', ['accepts', 'ports']);
  const released = new Set(recordsBehind(pl.q).definitions.flatMap((x) => x.revisions).filter((r) => r.state === 'released').map((r) => r.id));
  all.finish((r) => [...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)].every((id) => released.has(id)));
}
