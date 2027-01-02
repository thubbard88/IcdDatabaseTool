import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { addPort, joinPorts, movePort, removeLine, renameBlock, renamePort, setBlock, setBlockKind, setOrder, setPort, setRate, type Result } from '../../../core/blocks/edit';
import { portById, portsInOrder } from '../../../core/blocks/find';
import { typeOfPort } from '../../../core/blocks/types';
import { BASIC_TYPES, type BlockKind, type BlockPort, type DataType, type Project, type SoftwareBlock } from '../../../core/model/types';
import type { BlockItem } from '../../../core/targets';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import { Editing } from '../readOnly/Editing';
import { KIND, valueWords } from './words';

/** The values of what is selected, to change them. Each change is one edit, and a refusal stands under its field. */

/** Does an edit and answers why it was refused, or nothing when it was done. */
export type Act = (said: string, edit: (p: Project) => Result) => string | undefined;

interface Props {
  found: BlockItem;
  act: Act;
  /** What joining from the selected port is called. Absent where no line can be joined. */
  joinLabel?: string;
  /** Starts it. */
  onJoin: (from: string) => void;
  /** Asks before a block or a port is removed. */
  onRemove: (id: string) => void;
}

/**
 * A value that is typed. It is taken over on Enter or when the field is left. What was typed stays while the project
 * changes under it, and after a refusal.
 */
function Field({ label, value, onDo }: { label: string; value: string; onDo: (text: string) => string | undefined }) {
  const [draft, setDraft] = useState<string>();
  const [why, setWhy] = useState<string>();
  const commit = () => {
    if (draft === undefined) return;
    const refused = draft === value ? undefined : onDo(draft);
    setWhy(refused);
    if (refused === undefined) setDraft(undefined);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') commit();
    else if (e.key === 'Escape') { setDraft(undefined); setWhy(undefined); }
  };
  return (
    <div className="bk-field">
      <label><span>{label}</span><input value={draft ?? value} aria-invalid={why !== undefined || undefined} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} /></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

/** A choice that takes effect at once. */
function Choice({ label, value, options, onDo }: { label: string; value: string; options: [value: string, text: string][]; onDo: (value: string) => string | undefined }) {
  const [why, setWhy] = useState<string>();
  return (
    <div className="bk-field">
      <label><span>{label}</span><select value={value} onChange={(e) => setWhy(onDo(e.target.value))}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

function Check({ label, checked, onDo }: { label: string; checked: boolean; onDo: (on: boolean) => string | undefined }) {
  const [why, setWhy] = useState<string>();
  return (
    <div className="bk-field">
      <label className="bk-check"><input type="checkbox" checked={checked} onChange={(e) => setWhy(onDo(e.target.checked))} /> {label}</label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

/** A number, or nothing. What is no number is refused by the edit, with its sentence. */
const numberOf = (text: string) => (text.trim() === '' ? undefined : Number(text));

function typeOptions(p: Project, now: string | undefined): [string, string][] {
  const all: [string, string][] = [...BASIC_TYPES.map((x): [string, string] => [x, x]), ...(p.blockTypes ?? []).map((t): [string, string] => [t.id, t.name])];
  return [['', 'not set'], ...all, ...(now && !all.some(([v]) => v === now) ? [[now, 'a type that is gone'] as [string, string]] : [])];
}

function BlockForm({ block, act, onRemove }: { block: SoftwareBlock; act: Act; onRemove: (id: string) => void }) {
  const [port, setNewPort] = useState('');
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [type, setType] = useState('double');
  const [why, setWhy] = useState<string>();
  const { project } = useProject();
  const root = block.parent === undefined;
  const add = () => {
    const name = port.trim();
    const refused = act(`Added port ${name} to block ${block.name}`, (p) => addPort(p, block.id, { name, direction, ...(type ? { type: { base: type } } : {}) }));
    setWhy(refused);
    if (refused === undefined) setNewPort('');
  };
  return (
    <>
      <Field label="Name" value={block.name} onDo={(name) => act(`Renamed block ${block.name} to ${name.trim()}`, (p) => renameBlock(p, block.id, name.trim()))} />
      <Choice label="Kind" value={block.kind} options={(Object.keys(KIND) as BlockKind[]).map((k) => [k, KIND[k]])} onDo={(kind) => act(`Made block ${block.name} a ${KIND[kind as BlockKind]}`, (p) => setBlockKind(p, block.id, kind as BlockKind))} />
      <Field label="Description" value={block.description ?? ''} onDo={(description) => act(`Changed the description of block ${block.name}`, (p) => setBlock(p, block.id, { description }))} />
      <Field label="Rate in Hz" value={String(block.rateHz ?? '')} onDo={(text) => act(`Set the rate of block ${block.name}`, (p) => setRate(p, block.id, numberOf(text)))} />
      {!root && <Field label="Start step" value={String(block.startStep ?? '')} onDo={(text) => act(`Set the start step of block ${block.name}`, (p) => setRate(p, block.id, block.rateHz, numberOf(text)))} />}
      {!root && <Field label="Order" value={String(block.order ?? '')} onDo={(text) => act(`Set the order of block ${block.name}`, (p) => setOrder(p, block.id, numberOf(text)))} />}
      <fieldset className="bk-add">
        <legend>Add a port</legend>
        <label><span>Port name</span><input value={port} onChange={(e) => setNewPort(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} /></label>
        <label><span>Direction</span><select value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')}><option value="in">in port</option><option value="out">out port</option></select></label>
        <label><span>Data type</span><select value={type} onChange={(e) => setType(e.target.value)}>{typeOptions(project, type).map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
        <button type="button" className="btn" onClick={add}>Add port</button>
        {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
      </fieldset>
      <button type="button" className="btn danger" onClick={() => onRemove(block.id)}>Remove block</button>
    </>
  );
}

function Marks({ line, port, act }: { line: string; port: BlockPort; act: Act }) {
  const { project } = useProject();
  const mark = (marks: { delayed?: boolean; rateChange?: boolean }, said: string) => act(said, (p) => joinPorts(p, portById(p, line)?.from ?? '', line, marks));
  return (
    <>
      {port.direction === 'in' && <Check label="Delay: reads the value of the last step" checked={!!port.delayed} onDo={(delayed) => mark({ delayed }, `${delayed ? 'Put a delay on' : 'Took the delay off'} the line to ${port.name}`)} />}
      {portById(project, line) && <Check label="Rate change: the line may join two rates" checked={!!port.rateChange} onDo={(rateChange) => mark({ rateChange }, `Changed the rate change of the line to ${port.name}`)} />}
    </>
  );
}

function PortForm({ block, port, act, joinLabel, onJoin, onRemove }: { block: SoftwareBlock; port: BlockPort; act: Act; joinLabel?: string; onJoin: Props['onJoin']; onRemove: Props['onRemove'] }) {
  const { project } = useProject();
  const type = port.type;
  const ports = portsInOrder(block);
  const at = ports.findIndex((x) => x.id === port.id);
  const said = (what: string) => `${what} of port ${block.name}.${port.name}`;
  const typed = (next: DataType | undefined) => act(said('Set the data type'), (p) => setPort(p, port.id, { type: next }));
  const passable = block.kind === 'code' && port.direction === 'out' && !port.call;
  const firstValue = !port.call && (port.direction === 'out' ? port.passesOn === undefined : port.optional);
  const enumeration = project.blockTypes?.find((t) => t.id === typeOfPort(project, port)?.base && t.kind === 'enum');
  return (
    <>
      <Field label="Port name" value={port.name} onDo={(name) => act(said('Changed the name'), (p) => renamePort(p, port.id, name.trim()))} />
      <Field label="Place among the ports" value={String(at + 1)} onDo={(text) => act(said('Changed the place'), (p) => movePort(p, port.id, Number(text)))} />
      {!port.call && (
        <>
          <Choice label="Data type" value={type?.base ?? ''} options={typeOptions(project, type?.base)} onDo={(base) => typed(base ? { ...type, base } : undefined)} />
          {type && <Field label="Length of the array" value={String(type.length ?? '')} onDo={(text) => { const { length: _was, ...rest } = type; const length = numberOf(text); return typed(length === undefined ? rest : { ...rest, length }); }} />}
          {type && <Field label="Unit" value={type.unit ?? ''} onDo={(unit) => { const { unit: _was, ...rest } = type; return typed(unit.trim() ? { ...rest, unit: unit.trim() } : rest); }} />}
        </>
      )}
      {!port.call && port.direction === 'in' && <Check label="Optional: may have no line" checked={!!port.optional} onDo={(optional) => act(said('Changed "optional"'), (p) => setPort(p, port.id, { optional }))} />}
      {passable && (
        <Choice label="Passes on" value={port.passesOn ?? ''}
          options={[['', 'nothing'], ...ports.filter((x) => x.direction === 'in' && !x.call).map((x): [string, string] => [x.id, x.name])]}
          onDo={(passesOn) => act(said('Changed "passes on"'), (p) => setPort(p, port.id, { passesOn: passesOn || undefined }))} />
      )}
      {firstValue && (enumeration
        ? <Choice label="First value" value={port.initial ?? ''} options={[['', 'not set'], ...(enumeration.values ?? []).map((v): [string, string] => [v.id, valueWords(project, type, v.id)])]}
          onDo={(initial) => act(said('Set the first value'), (p) => setPort(p, port.id, { initial: initial || undefined }))} />
        : <Field label="First value" value={port.initial ?? ''} onDo={(initial) => act(said('Set the first value'), (p) => setPort(p, port.id, { initial: initial.trim() || undefined }))} />)}
      {port.from !== undefined && !port.call && <Marks line={port.id} port={port} act={act} />}
      <div className="row">
        {joinLabel && <button type="button" className="btn" onClick={() => onJoin(port.id)}>{joinLabel}</button>}
        {(port.from !== undefined || port.calls !== undefined) && <button type="button" className="btn" onClick={() => act(`Removed the line at port ${block.name}.${port.name}`, (p) => removeLine(p, port.id))}>Remove line</button>}
        <button type="button" className="btn danger" onClick={() => onRemove(port.id)}>Remove port</button>
      </div>
    </>
  );
}

export function EditPanel({ found, act, joinLabel, onJoin, onRemove }: Props) {
  let body: ReactNode;
  if (found.kind === 'block') body = <BlockForm key={found.block.id} block={found.block} act={act} onRemove={onRemove} />;
  else if (found.kind === 'port') body = <PortForm key={found.port.id} block={found.block} port={found.port} act={act} joinLabel={joinLabel} onJoin={onJoin} onRemove={onRemove} />;
  // A line is known by the port that keeps it, so what is set on a line is set on that port.
  else if (found.kind === 'line' && found.port) body = <PortForm key={found.port.id} block={found.block} port={found.port} act={act} joinLabel={joinLabel} onJoin={onJoin} onRemove={onRemove} />;
  else return null;
  return (
    <section aria-label="Change the selection">
      <Panel title="Change">
        <Editing><div className="bk-edit">{body}</div></Editing>
      </Panel>
    </section>
  );
}
