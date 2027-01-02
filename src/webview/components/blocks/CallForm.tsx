import { useRef, useState } from 'react';
import { setPort } from '../../../core/blocks/edit';
import type { BlockPort, CallParameter, CallSignature, SoftwareBlock } from '../../../core/model/types';
import { useProject } from '../../model/store';
import { useUnapplied } from '../Unapplied';
import { Choice, Field, TypeFields, type Act } from './Fields';
import { inPlace, stepped } from './order';
import { Entry } from './Parts';

/** The parameters and the result of a call port. Each change is one edit of the whole signature. */
export function CallForm({ block, port, act }: { block: SoftwareBlock; port: BlockPort; act: Act }) {
  const { project } = useProject();
  const [name, setName] = useState('');
  const [why, setWhy] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  useUnapplied('new-parameter', 'New parameter', name.trim() !== '', () => { setName(''); setWhy(undefined); });
  const call = port.call!;
  const list = inPlace(call.parameters);
  const of = `${block.name}.${port.name}`;
  const set = (said: string, next: CallSignature) => act(`${said} of port ${of}`, (p) => setPort(p, port.id, { call: next }));
  const parameters = (said: string, next: CallParameter[]) => set(said, { ...call, parameters: next });
  const one = (x: CallParameter, said: string, change: Partial<CallParameter>) => parameters(said, list.map((y) => (y === x ? { ...x, ...change } : y)));
  const add = () => {
    // A new parameter has no ID yet: the edit gives it one.
    const refused = parameters(`Added parameter ${name.trim()}`, [...list, { id: '', name: name.trim(), place: list.reduce((most, x) => Math.max(most, x.place), 0) + 1, type: { base: 'double' }, direction: 'in' }]);
    setWhy(refused);
    if (refused === undefined) setName('');
  };
  return (
    <>
      {list.map((x, at) => (
        <Entry key={x.id} what={`parameter ${x.name}`} at={at} count={list.length}
          onMove={(by) => setWhy(parameters('Moved a parameter', stepped(list, at, by)))}
          onRemove={() => { const refused = parameters(`Removed parameter ${x.name}`, list.filter((y) => y !== x)); setWhy(refused); if (refused === undefined) input.current?.focus(); }}>
          <Field label="Parameter" value={x.name} onDo={(text) => one(x, 'Renamed a parameter', { name: text.trim() })} />
          <Choice label="Goes" value={x.direction} options={[['in', 'in, from the caller'], ['out', 'out, to the caller']]} onDo={(direction) => one(x, 'Changed a parameter', { direction: direction as 'in' | 'out' })} />
          <TypeFields project={project} type={x.type} of={`parameter ${x.name}`} required onDo={(type) => one(x, 'Changed a parameter', { type: type! })} />
        </Entry>
      ))}
      <fieldset className="bk-add">
        <legend>Add a parameter</legend>
        <label><span>Name of the new parameter</span><input ref={input} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} /></label>
        <button type="button" className="btn" onClick={add}>Add parameter</button>
        {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
      </fieldset>
      <TypeFields project={project} type={call.returns} of="the result" onDo={(returns) => {
        const { returns: _was, ...rest } = call;
        return set('Changed the result', returns ? { ...rest, returns } : rest);
      }} />
    </>
  );
}
