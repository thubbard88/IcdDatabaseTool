import { useState, type ReactNode } from 'react';
import { addPort, joinPorts, movePort, removeLine, renameBlock, renamePort, setBlock, setBlockKind, setOrder, setPort, setRate } from '../../../core/blocks/edit';
import { portById, portsInOrder } from '../../../core/blocks/find';
import { typeOfPort } from '../../../core/blocks/types';
import type { BlockKind, BlockPort, DataType, SoftwareBlock } from '../../../core/model/types';
import type { BlockItem } from '../../../core/targets';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import { useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';
import { BindingFields } from './Binding';
import { CallForm } from './CallForm';
import { Check, Choice, Field, numberOf, TypeFields, typeOptions, type Act } from './Fields';
import { RunsOn } from './RunsOn';
import { KIND, valueWords } from './words';

/** The values of what is selected, to change them. Each change is one edit, and a refusal stands under its field. */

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

/** In the list of data types of a new port: a call port has none. */
const CALL = 'call';

function BlockForm({ block, act, onRemove }: { block: SoftwareBlock; act: Act; onRemove: (id: string) => void }) {
  const [port, setNewPort] = useState('');
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [type, setType] = useState('double');
  const [why, setWhy] = useState<string>();
  useUnapplied('new-port', 'New port', port.trim() !== '', () => { setNewPort(''); setWhy(undefined); });
  const { project } = useProject();
  const root = block.parent === undefined;
  const add = () => {
    const name = port.trim();
    const kind = type === CALL ? { call: { parameters: [] } } : type ? { type: { base: type } } : {};
    const refused = act(`Added port ${name} to block ${block.name}`, (p) => addPort(p, block.id, { name, direction, ...kind }));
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
      {root && <RunsOn block={block} act={act} />}
      <fieldset className="bk-add">
        <legend>Add a port</legend>
        <label><span>Port name</span><input value={port} onChange={(e) => setNewPort(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} /></label>
        <label><span>Direction</span><select value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')}><option value="in">in port</option><option value="out">out port</option></select></label>
        <label><span>Data type</span><select value={type} onChange={(e) => setType(e.target.value)}>{typeOptions(project, type === CALL ? undefined : type).map(([v, text]) => <option key={v} value={v}>{text}</option>)}<option value={CALL}>function call</option></select></label>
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
      <Field label="Description of the port" value={port.description ?? ''} onDo={(description) => act(said('Changed the description'), (p) => setPort(p, port.id, { description }))} />
      <Field label="Place among the ports" value={String(at + 1)} onDo={(text) => act(said('Changed the place'), (p) => movePort(p, port.id, Number(text)))} />
      {!port.call && <TypeFields project={project} type={type} onDo={typed} />}
      {port.call && <CallForm block={block} port={port} act={act} />}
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
      {block.parent === undefined && !port.call && <BindingFields block={block} port={port} act={act} />}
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
