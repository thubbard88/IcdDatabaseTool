import { setBlock } from '../../../core/blocks/edit';
import { bindChoices, lruByUid, messagesFor, setBinding, setRateChange, uidOf, variableOf, type BindTarget } from '../../../core/blocks/binding';
import type { BlockPort, PortBinding, Project, SoftwareBlock } from '../../../core/model/types';
import { messageText } from '../../../core/sources';
import { useProject } from '../../model/store';
import { Check, Choice, type Act } from './BindingControls';

/** What a port of a root block is in the ICD, and which LRUs run the block (issue 452). */

const nameOfLru = (p: Project, uid: string) => lruByUid(p, uid)?.id ?? 'an LRU that is gone';

export function RunsOn({ block, act }: { block: SoftwareBlock; act: Act }) {
  const { project } = useProject();
  const now = block.lrus ?? [];
  const here = project.devices.map(uidOf);
  return (
    <fieldset className="bk-add">
      <legend>Runs on</legend>
      {[...here, ...now.filter((uid) => !here.includes(uid))].map((uid) => (
        <Check key={uid} label={nameOfLru(project, uid)} checked={now.includes(uid)}
          onDo={(on) => act(`Changed the LRUs that run block ${block.name}`, (p) => setBlock(p, block.id, { lrus: on ? [...now, uid] : now.filter((x) => x !== uid) }))} />
      ))}
    </fieldset>
  );
}

const valueOf = (x: { signal?: string; discrete?: string } | undefined) => (x?.discrete !== undefined ? `d:${x.discrete}` : x?.signal !== undefined ? `s:${x.signal}` : '');
const targetOf = (value: string): BindTarget | undefined => (value === '' ? undefined : value.startsWith('d:') ? { discrete: value.slice(2) } : { signal: value.slice(2) });

/** The choice for one LRU. `uid` absent: the block runs on one, and the binding is for all. */
function OneBinding({ port, uid, lru, label, act, said }: { port: BlockPort; uid?: string; lru: string; label: string; act: Act; said: string }) {
  const { project } = useProject();
  const bound: PortBinding | undefined = port.icd?.find((x) => x.lru === lru) ?? port.icd?.find((x) => x.lru === undefined);
  const choices = bindChoices(project, port.id, lru);
  const value = valueOf(bound);
  const options: [string, string][] = [['', 'not bound'], ...choices.map((c): [string, string] => [valueOf(c), [c.name, c.unit && `(${c.unit})`, c.variable && `· variable ${c.variable}`].filter(Boolean).join(' ')])];
  // What is bound and cannot be chosen stays to be seen.
  if (value && !options.some(([v]) => v === value)) {
    const name = bound!.signal !== undefined ? project.signals.find((s) => s.id === bound!.signal)?.name : project.discreteLinks.flatMap((l) => l.discretes).find((d) => d.id === bound!.discrete)?.name;
    options.push([value, name ? `${name}, which is not ${port.direction === 'in' ? 'received' : 'sent'} there` : 'one that is gone']);
  }
  const device = lruByUid(project, lru);
  const messages = bound?.signal !== undefined && device ? messagesFor(project, device, bound.signal, port.direction) : [];
  const variable = bound?.signal !== undefined ? variableOf(project, port.id, lru, bound.signal, bound.message) : undefined;
  const bind = (target: BindTarget | undefined) => act(said, (p) => setBinding(p, port.id, uid, target));
  return (
    <>
      <Choice label={label} value={value} options={options} onDo={(v) => bind(targetOf(v))} />
      {bound?.signal !== undefined && (messages.length > 1 || bound.message !== undefined) && (
        <Choice label={`Message at ${nameOfLru(project, lru)}`} value={bound.message ?? ''}
          options={[['', 'any'], ...messages.map((m): [string, string] => [m.id, messageText(project, m)])]}
          onDo={(message) => bind({ signal: bound.signal!, ...(message ? { message } : {}) })} />
      )}
      {variable && <p className="secondary">{variable.differs ?? `Software variable in ${nameOfLru(project, lru)}: ${variable.variable}. The names agree.`}</p>}
    </>
  );
}

export function BindingFields({ block, port, act }: { block: SoftwareBlock; port: BlockPort; act: Act }) {
  const runs = block.lrus ?? [];
  // A binding for an LRU that no longer runs the block is kept, and stays to be seen and taken away.
  const lrus = [...runs, ...(port.icd ?? []).flatMap((x) => (x.lru !== undefined && !runs.includes(x.lru) ? [x.lru] : []))];
  const { project } = useProject();
  const said = `Changed what port ${block.name}.${port.name} is in the ICD`;
  // One LRU: one choice, which keeps the name of the LRU where the binding has it already.
  const one = runs.length === 1;
  return (
    <fieldset className="bk-add">
      <legend>In the ICD</legend>
      {!runs.length && <p className="secondary">Say first which LRUs run block {block.name}: select the block.</p>}
      {lrus.map((lru) => (
        <OneBinding key={lru} port={port} lru={lru} uid={one && runs[0] === lru && !port.icd?.some((x) => x.lru === lru) ? undefined : lru} label={`Signal at ${nameOfLru(project, lru)}`} act={act} said={said} />
      ))}
      {port.direction === 'in' && !!port.icd?.length && (
        <Check label="Rate change: the signal may arrive faster or slower than it is read" checked={!!port.rateChange}
          onDo={(on) => act(`Changed the rate change of port ${block.name}.${port.name}`, (p) => setRateChange(p, port.id, on))} />
      )}
    </fieldset>
  );
}
