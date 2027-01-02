import { useState } from 'react';
import { addPort, renamePort, setPort, setRate } from '../../../core/blocks/edit';
import { portsInOrder } from '../../../core/blocks/find';
import { elementsOf, joinLogic, removeLogicLine } from '../../../core/blocks/logic/edit';
import type { LogicFault } from '../../../core/blocks/logic/rules';
import type { BlockPort, DataType, SoftwareBlock } from '../../../core/model/types';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { rateWords } from '../blocks/words';
import { type Act, typeChoices } from './ElementForm';
import { Choice, Text } from './Field';

/** The values of the block itself and of its ports, as far as they matter inside a logic block. */

export function PortFields({ block, port, names, faults, act, onRemove }: { block: SoftwareBlock; port: BlockPort; names: ReadonlyMap<string, string>; faults: readonly LogicFault[]; act: Act; onRemove: (id: string) => void }) {
  const { project } = useProject();
  const type = port.type;
  const out = port.direction === 'out';
  const typed = (next: DataType) => act(`Set the data type of port ${port.name}`, (p) => setPort(p, port.id, { type: next }));
  const part = (change: Partial<DataType>) => {
    const next = { ...(type ?? { base: 'bool' }), ...change };
    if (next.length === undefined) delete next.length;
    if (!next.unit) delete next.unit;
    return next;
  };
  return (
    <div className="bk-edit">
      <p className="secondary">{out ? 'Out port' : 'In port'} of {block.name}.</p>
      {faults.filter((f) => f.about.includes(port.id)).map((f) => <p key={f.text} className="callout warn"><strong>! Error.</strong> {f.text}</p>)}
      <Editing>
        <div className="bk-edit">
          <Text label="Port name" value={port.name} onDo={(name) => act(`Renamed port ${port.name} to ${name.trim()}`, (p) => renamePort(p, port.id, name.trim()))} />
          <Choice label="Data type" value={type?.base ?? ''} options={typeChoices(project, type?.base)} onDo={(base) => typed(part({ base }))} />
          <Text label="Length of the array" value={String(type?.length ?? '')} onDo={(text) => typed(part({ length: text.trim() ? Number(text) : undefined }))} />
          <Text label="Unit" value={type?.unit ?? ''} onDo={(unit) => typed(part({ unit: unit.trim() }))} />
          {out && (
            <Choice
              name="first-source" label="Comes from" value={port.from ?? ''}
              options={[['', 'nothing'], ...block.ports.filter((x) => x.direction === 'in' && !x.call).map((x): [string, string] => [x.id, x.name]), ...elementsOf(block).map((e): [string, string] => [e.id, names.get(e.id)!])]}
              onDo={(source) => act(source ? `Joined ${names.get(source)} to ${port.name}` : `Removed the line to ${port.name}`, (p) => (source ? joinLogic(p, block.id, source, { port: port.id }) : removeLogicLine(p, block.id, port.id)))}
            />
          )}
          <button type="button" className="btn danger" onClick={() => onRemove(port.id)}>Remove port</button>
        </div>
      </Editing>
    </div>
  );
}

export function BlockFields({ block, act }: { block: SoftwareBlock; act: Act }) {
  const { project } = useProject();
  const [name, setName] = useState('');
  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [base, setBase] = useState('bool');
  const [why, setWhy] = useState<string>();
  const addOne = () => {
    const port = name.trim();
    const refused = act(`Added port ${port} to block ${block.name}`, (p) => addPort(p, block.id, { name: port, direction, type: { base } }));
    setWhy(refused);
    if (refused === undefined) setName('');
  };
  return (
    <div className="bk-edit">
      <p className="secondary">Ports: {portsInOrder(block).map((x) => x.name).join(', ') || 'none'}. Rate: {rateWords(project, block)}.</p>
      <Editing>
        <div className="bk-edit">
          <Text label="Rate in Hz. Time elements need a rate" value={String(block.rateHz ?? '')} onDo={(text) => act(`Set the rate of block ${block.name}`, (p) => setRate(p, block.id, text.trim() ? Number(text) : undefined))} />
          <fieldset className="bk-add">
            <legend>Add a port</legend>
            <label><span>Port name</span><input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addOne(); }} /></label>
            <label><span>Direction</span><select value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')}><option value="in">in port</option><option value="out">out port</option></select></label>
            <label><span>Data type</span><select value={base} onChange={(e) => setBase(e.target.value)}>{typeChoices(project, base).map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
            <button type="button" className="btn" onClick={addOne}>Add port</button>
            {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
          </fieldset>
        </div>
      </Editing>
    </div>
  );
}
