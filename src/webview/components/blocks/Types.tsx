import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import { addBlockType, removeBlockType, setBlockType, usesOfType, type NewType } from '../../../core/blocks/edit';
import { typeById } from '../../../core/blocks/types';
import type { BlockEnumValue, BlockType, BlockTypeMember, Project } from '../../../core/model/types';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { Columns, Panel } from '../ui';
import { applied, leaving } from '../../lib/openEdits';
import { useChanged, useUnapplied } from '../Unapplied';
import { beginsOtherwise, newlyWrong } from './breaks';
import { Choice, Field, TypeFields, type Act } from './Fields';
import { inPlace, stepped } from './order';
import { Entry } from './Parts';
import { typeWords, valueWords } from './words';

/** The data types of the blocks: structs, enumerations, and types that a header of hand-written code has. */

const KINDS: Record<BlockType['kind'], string> = { struct: 'struct', enum: 'enumeration', opaque: 'opaque type' };
const WHOLE = ['int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64'];

/** The largest number of a value, and one more. */
const nextNumber = (values: readonly BlockEnumValue[]) => String(values.reduce((most, v) => (/^-?\d+$/.test(v.number) && BigInt(v.number) >= most ? BigInt(v.number) + 1n : most), 0n));
const nextPlace = (list: readonly { place: number }[]) => list.reduce((most, x) => Math.max(most, x.place), 0) + 1;

/** A new type has the least that its kind needs. The rest is set afterwards. */
function AddType({ onDo }: { onDo: (type: NewType) => string | undefined }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<BlockType['kind']>('struct');
  const [first, setFirst] = useState('');
  const [cppName, setCppName] = useState('');
  const [why, setWhy] = useState<string>();
  const clear = () => { setName(''); setKind('struct'); setFirst(''); setCppName(''); setWhy(undefined); };
  useUnapplied('new-type', 'New type', useChanged([name, kind, first, cppName]), clear);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const own = kind === 'enum' ? { base: 'uint8', values: [{ name: first.trim(), place: 1, number: '0' }] } : kind === 'opaque' ? { cppName: cppName.trim() } : {};
    const refused = onDo({ name: name.trim(), kind, ...own });
    setWhy(refused);
    if (refused === undefined) clear();
  };
  return (
    <form className="bk-edit" onSubmit={submit}>
      <label><span>Name of the new type</span><input name="type" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label><span>Kind of the new type</span><select value={kind} onChange={(e) => setKind(e.target.value as BlockType['kind'])}>{Object.entries(KINDS).map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
      {kind === 'enum' && <label><span>Name of its first value, with the number 0</span><input value={first} onChange={(e) => setFirst(e.target.value)} /></label>}
      {kind === 'opaque' && <label><span>C++ name of the type</span><input value={cppName} onChange={(e) => setCppName(e.target.value)} /></label>}
      <button type="submit" className="btn">Add type</button>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </form>
  );
}

const CODE = [['header', 'Header to include'], ['cppName', 'C++ name'], ['target', 'Bazel label'], ['initial', 'First value, a C++ expression']] as const;

/** A type that a header has. The four fields are one thing, so they are set together. */
function Existing({ type, onDo }: { type: BlockType; onDo: (change: Partial<BlockType>) => string | undefined }) {
  // A field that was not typed in follows the project.
  const [draft, setDraft] = useState<Partial<Record<(typeof CODE)[number][0], string>>>({});
  const [why, setWhy] = useState<string>();
  useUnapplied('type-in-code', `The type in code of ${type.name}`, CODE.some(([key]) => (draft[key] ?? type[key] ?? '').trim() !== (type[key] ?? '')), () => { setDraft({}); setWhy(undefined); });
  const fields = CODE.filter(([key]) => key !== 'initial' || type.kind !== 'enum');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const refused = onDo(Object.fromEntries(fields.map(([key]) => [key, (draft[key] ?? type[key] ?? '').trim() || undefined])));
    setWhy(refused);
    if (refused === undefined) setDraft({});
  };
  const title = type.kind === 'opaque' ? 'The type in code' : 'Exists in hand-written code';
  return (
    <form className="bk-add" onSubmit={submit} aria-label={title}>
      <h3>{title}</h3>
      {type.kind !== 'opaque' && <p className="secondary">Leave all empty for a type that is generated.</p>}
      {fields.map(([key, label]) => <label key={key}><span>{label}</span><input value={draft[key] ?? type[key] ?? ''} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} /></label>)}
      <button type="submit" className="btn">Set</button>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </form>
  );
}

/** The list of members or of values, and the name of a new one. */
function NewEntry({ what, input, onAdd, why }: { what: string; input: RefObject<HTMLInputElement | null>; onAdd: (name: string) => boolean; why?: string }) {
  const [name, setName] = useState('');
  useUnapplied(`new-${what}`, `New ${what}`, name.trim() !== '', () => setName(''));
  const add = () => { if (onAdd(name.trim())) setName(''); };
  return (
    <div className="bk-add">
      <label><span>Name of the new {what}</span><input ref={input} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} /></label>
      <button type="button" className="btn" onClick={add}>Add {what}</button>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

function Members({ project, type, set }: { project: Project; type: BlockType; set: (said: string, members: BlockTypeMember[]) => string | undefined }) {
  const [why, setWhy] = useState<string>();
  const add = useRef<HTMLInputElement>(null);
  const list = inPlace(type.members);
  const existing = !!type.header || !!type.cppName;
  const one = (x: BlockTypeMember, change: Partial<BlockTypeMember>) => {
    const next = { ...x, ...change };
    if (next.initial === undefined) delete next.initial;
    return set(`Changed member ${type.name}.${x.name}`, list.map((y) => (y === x ? next : y)));
  };
  const did = (refused: string | undefined) => { setWhy(refused); return refused === undefined; };
  return (
    <>
      <h3>Members</h3>
      {list.length === 0 && <p className="secondary">No members.</p>}
      {list.map((x, at) => {
        const held = typeById(project, x.type.base);
        return (
          <Entry key={x.id} what={`member ${x.name}`} at={at} count={list.length}
            onMove={(by) => did(set(`Moved member ${type.name}.${x.name}`, stepped(list, at, by)))}
            onRemove={() => { if (did(set(`Removed member ${type.name}.${x.name}`, list.filter((y) => y !== x)))) add.current?.focus(); }}>
            <Field label="Name" value={x.name} onDo={(text) => one(x, { name: text.trim() })} />
            <TypeFields project={project} type={x.type} of={`member ${x.name}`} without={type.id} required onDo={(next) => one(x, { type: next! })} />
            {!existing && (held?.kind === 'enum'
              ? <Choice label="First value" value={x.initial ?? ''} options={[['', 'not set'], ...(held.values ?? []).map((v): [string, string] => [v.id, valueWords(project, x.type, v.id)])]} onDo={(initial) => one(x, { initial: initial || undefined })} />
              : !held && <Field label="First value" value={x.initial ?? ''} onDo={(initial) => one(x, { initial: initial.trim() || undefined })} />)}
          </Entry>
        );
      })}
      <NewEntry what="member" input={add} why={why} onAdd={(name) => did(set(`Added member ${name} to type ${type.name}`, [...list, { id: '', name, place: nextPlace(list), type: { base: 'double' } }]))} />
    </>
  );
}

function Values({ type, set }: { type: BlockType; set: (said: string, values: BlockEnumValue[]) => string | undefined }) {
  const [why, setWhy] = useState<string>();
  const add = useRef<HTMLInputElement>(null);
  const list = inPlace(type.values);
  const one = (x: BlockEnumValue, change: Partial<BlockEnumValue>) => {
    const next = { ...x, ...change };
    if (!next.description) delete next.description;
    return set(`Changed value ${type.name}::${x.name}`, list.map((y) => (y === x ? next : y)));
  };
  const did = (refused: string | undefined) => { setWhy(refused); return refused === undefined; };
  return (
    <>
      <h3>Values</h3>
      {list.map((x, at) => (
        <Entry key={x.id} what={`value ${x.name}`} at={at} count={list.length}
          onMove={(by) => did(set(`Moved value ${type.name}::${x.name}`, stepped(list, at, by)))}
          onRemove={() => { if (did(set(`Removed value ${type.name}::${x.name}`, list.filter((y) => y !== x)))) add.current?.focus(); }}>
          <Field label="Name" value={x.name} onDo={(text) => one(x, { name: text.trim() })} />
          <Field label="Number" value={x.number} onDo={(text) => one(x, { number: text.trim() })} />
          <Field label="Description" value={x.description ?? ''} onDo={(text) => one(x, { description: text.trim() })} />
        </Entry>
      ))}
      <NewEntry what="value" input={add} why={why} onAdd={(name) => did(set(`Added value ${name} to type ${type.name}`, [...list, { id: '', name, place: nextPlace(list), number: nextNumber(list) }]))} />
    </>
  );
}

function OneType({ project, type, act, onRemove }: { project: Project; type: BlockType; act: Act; onRemove: () => string | undefined }) {
  const [why, setWhy] = useState<string>();
  /** What the last change of the type made wrong, and the project in which that was so. */
  const [broke, setBroke] = useState<{ of: Project; texts: string[] }>();
  const { current } = useProject();
  const uses = useMemo(() => usesOfType(project, type), [project, type]);
  const set = (said: string, change: Partial<BlockType>) => {
    const before = current();
    const refused = act(said, (p) => setBlockType(p, { id: type.id, name: typeById(p, type.id)?.name ?? type.name, kind: type.kind, ...change }));
    if (refused === undefined) setBroke({ of: current(), texts: [...beginsOtherwise(before, current(), type.id), ...newlyWrong(before, current())] });
    return refused;
  };
  const texts = broke?.of === project ? broke.texts : [];
  const title = `${KINDS[type.kind][0].toUpperCase()}${KINDS[type.kind].slice(1)} ${type.name}`;
  return (
    <section aria-label={title}>
      <Panel title={title}>
        {texts.length > 0 && (
          <div className="callout warn" role="alert">
            This change breaks something, or changes what the program does. Undo takes it back.
            <ul>{texts.slice(0, 8).map((text) => <li key={text}>{text}</li>)}{texts.length > 8 && <li>And {texts.length - 8} more. Checks has all.</li>}</ul>
          </div>
        )}
        <h3>Where it is used</h3>
        {uses.length === 0 ? <p className="secondary">Nowhere.</p> : <ul aria-label={`Where ${type.name} is used`}>{uses.map((x) => <li key={x}>{x}</li>)}</ul>}
        {type.members && <p className="secondary">Members: {inPlace(type.members).map((m) => `${m.name}: ${typeWords(project, m.type)}`).join(', ') || 'none'}</p>}
        {type.values && <p className="secondary">Values: {inPlace(type.values).map((v) => `${v.name} = ${v.number}`).join(', ')}</p>}
        <Editing>
          <div className="bk-edit">
            <Field label="Type name" value={type.name} onDo={(name) => set(`Renamed type ${type.name} to ${name.trim()}`, { name: name.trim() })} />
            <Field label="Description of the type" value={type.description ?? ''} onDo={(description) => set(`Changed the description of type ${type.name}`, { description: description.trim() || undefined })} />
            {type.kind === 'enum' && <Choice label="Number type below it" value={type.base ?? ''} options={WHOLE.map((x): [string, string] => [x, x])} onDo={(base) => set(`Changed the number type of ${type.name}`, { base })} />}
            {type.kind === 'struct' && <Members project={project} type={type} set={(said, members) => set(said, { members })} />}
            {type.kind === 'enum' && <Values type={type} set={(said, values) => set(said, { values })} />}
            <Existing type={type} onDo={(change) => set(`Changed the type in code of ${type.name}`, change)} />
            <button type="button" className="btn danger" onClick={() => setWhy(onRemove())}>Remove type</button>
            {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
          </div>
        </Editing>
      </Panel>
    </section>
  );
}

export function Types({ act }: { act: Act }) {
  const { project } = useProject();
  const [chosen, choose] = useView<string | undefined>('blocks/type', undefined);
  const types = useMemo(() => [...(project.blockTypes ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [project.blockTypes]);
  const type = chosen === undefined ? undefined : typeById(project, chosen);
  const box = useRef<HTMLDivElement>(null);
  // After a type was removed, the keyboard goes to where a new one is named.
  const [removed, setRemoved] = useState(0);
  useEffect(() => { if (removed) box.current?.querySelector<HTMLInputElement>('[name="type"]')?.focus(); }, [removed]);
  const add = (next: NewType) => {
    let id: string | undefined;
    const refused = act(`Added type ${next.name}`, (p) => { const r = addBlockType(p, next); if (!('refused' in r)) id = r.id; return r; });
    // What is typed at the type that was open is not lost by the way.
    if (refused === undefined) { applied('new-type'); leaving(() => choose(id)); }
    return refused;
  };
  const remove = (x: BlockType) => {
    const refused = act(`Removed type ${x.name}`, (p) => removeBlockType(p, x.id));
    if (refused === undefined) { choose(undefined); setRemoved((n) => n + 1); }
    return refused;
  };
  return (
    <div ref={box}>
      <Columns
        main={(
          <Panel title="Types" note="A port, a member and a parameter can have a basic type, or one of these.">
            {types.length === 0 ? <p className="secondary">No types yet.</p> : (
              <div className="scroll-x">
                <table className="t" aria-label="Types">
                  <thead><tr><th scope="col">Name</th><th scope="col">Kind</th><th scope="col">Places of use</th></tr></thead>
                  <tbody>
                    {types.map((t) => (
                      <tr key={t.id} className={t.id === chosen ? 'selected' : undefined}>
                        <th scope="row"><button type="button" className="sig-link" aria-current={t.id === chosen || undefined} onClick={() => { if (t.id !== chosen) leaving(() => choose(t.id)); }}>{t.name}</button></th>
                        <td>{KINDS[t.kind]}</td>
                        <td>{usesOfType(project, t).length || 'none'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Editing><AddType onDo={add} /></Editing>
          </Panel>
        )}
        aside={type ? <OneType key={type.id} project={project} type={type} act={act} onRemove={() => remove(type)} /> : <p className="secondary">Select a type to change it.</p>}
      />
    </div>
  );
}
