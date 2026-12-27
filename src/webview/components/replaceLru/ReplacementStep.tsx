import { NEW_TYPE, typeOfDraft } from '../../lib/addLru';
import { typeOf } from '../../../core/ports';
import { deviceOf, inventoryOf, withDevice, withType, withTypeCopy, type ReplaceDraft } from '../../lib/replaceLru';
import { interfaceFit } from '../../../core/replaceInterface';
import { list, plural } from '../../../core/routing';
import type { Device, Project } from '../../../core/model/types';
import { someOf, TypeFields } from '../addLru/DeviceStep';
import { controlId, Pick, problemOf, Text } from '../guided/fields';
import { KeyValue, Panel } from '../ui';
import { calledWithSource } from '../../../core/sources';
import { InterfacePanel } from './InterfacePanel';
import type { StepProps } from './ReplaceLru';

function Way({ value, title, chosen, invalid, onChoose, children }: { value: 'keep' | 'new'; title: string; chosen: string; invalid: boolean; onChoose: (value: 'keep' | 'new') => void; children: string }) {
  return (
    <label className="as-check">
      <input type="radio" name="identity" id={controlId(`identity-${value}`)} aria-invalid={invalid || undefined} checked={chosen === value} onChange={() => onChoose(value)} />
      <span><strong>{title}</strong><br />{children}</span>
    </label>
  );
}

export function ReplacementStep({ base, draft, edit, problems }: StepProps) {
  const old = deviceOf(base, draft);
  const oldType = old && typeOf(base, old);
  const isNew = draft.typeId === NEW_TYPE;
  const type = isNew ? undefined : typeOfDraft(base, draft);
  const fit = old && interfaceFit(base, draft.old, type);
  const others = old && oldType ? inventoryOf(base, old).others : [];
  const setDevice = (part: Partial<ReplaceDraft['device']>) => edit((d) => ({ ...d, device: { ...d.device, ...part } }));
  const wrong = problemOf(problems, 'identity-keep');
  const way = { chosen: draft.identity, invalid: wrong.length > 0, onChoose: (identity: 'keep' | 'new') => edit((d) => ({ ...d, identity })) };
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="Hardware">
          <div className="as-form">
            <Pick field="old" label="LRU to replace" value={old ? draft.old : ''} onChange={(uid) => edit((d) => withDevice(d, uid))} problems={problems}>
              <option value="">Choose an LRU</option>
              {base.devices.filter((d) => d.uid).map((d) => <option key={d.uid} value={d.uid}>{d.id}</option>)}
            </Pick>
            <Pick field="typeId" label="Replacement hardware" value={draft.typeId} onChange={(typeId) => edit((d) => withType(d, typeId))} problems={problems}>
              <option value="">Choose a type</option>
              {(base.deviceTypes ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}{t.revision ? `, revision ${t.revision}` : ''}{t.id === oldType?.id ? ' (what it is now)' : ''}{fit?.own.typeIds.includes(t.id) && t.id !== oldType?.id ? ` (runs ${fit.label})` : ''}</option>)}
              <option value={NEW_TYPE}>New type</option>
            </Pick>
            {isNew && <TypeFields type={draft.type} onChange={(part) => edit((d) => ({ ...d, type: { ...d.type, ...part } }))} problems={problems} />}
          </div>
          {isNew && oldType && !draft.ports.length && (
            <div className="row as-gap"><button type="button" className="btn" onClick={() => edit((d) => withTypeCopy(d, oldType))}>Start from {oldType.name}</button><span className="as-hint">Copies its ports, to change in the next step. {oldType.name} itself stays as it is.</span></div>
          )}
        </Panel>
        {old && fit && type && <InterfacePanel fit={fit} device={old.id} />}
        {old && (
          <Panel title="Is it still the same LRU?">
            <fieldset aria-describedby={wrong.length ? controlId('identity-keep') + '-error' : undefined}>
              <legend>What the design calls {old.id}, {old.uid}</legend>
              <div className="stack">
                <Way {...way} value="keep" title={`Yes, ${old.id} gets other hardware`}>Its name, permanent ID, history and requirement IDs stay. Choose this for a new revision or another supplier in the same position.</Way>
                <Way {...way} value="new" title="No, a new LRU takes its place">It gets its own name, permanent ID and requirement IDs, and takes over the routing, mappings and wiring. The old LRU leaves the working copy. Releases and commits keep it.</Way>
              </div>
            </fieldset>
            {wrong.length > 0 && <span id={controlId('identity-keep') + '-error'} className="as-error">{wrong.join(' ')}</span>}
            {draft.identity === 'new' && (
              <div className="as-form as-gap">
                <Text field="name" label="Name of the new LRU" value={draft.device.name} onChange={(name) => setDevice({ name })} problems={problems} hint={`It will be ${draft.ids.device}`} />
                <Text field="title" label="What it is" value={draft.device.title} placeholder={old.title} onChange={(title) => setDevice({ title })} problems={problems} hint="Blank keeps the title of the old one" />
              </div>
            )}
          </Panel>
        )}
        {old && <InventoryPanel base={base} device={old} />}
      </div>
      <aside className="as-side" aria-label="About the hardware">
        {old && (
          <Panel title={`${old.id} now`}>
            <KeyValue rows={[['LRU type', oldType ? `${oldType.name}${oldType.revision ? `, revision ${oldType.revision}` : ''}` : <span className="warn">None</span>], ['Part number', oldType?.partNumber ?? old.hardwarePart], ['Title', old.title]]} />
            {!oldType && <p className="warn as-gap" style={{ fontSize: 13 }}>What its ports can do is not defined. What each connection needs is read from the messages on it.</p>}
            {others.length > 0 && <p className="as-gap" style={{ fontSize: 13 }}>{someOf(others)} {others.length === 1 ? 'is' : 'are'} the same type and {others.length === 1 ? 'does' : 'do'} not change. Neither does the type.</p>}
          </Panel>
        )}
        {type && (
          <Panel title={type.name} note="Replacement">
            <KeyValue rows={[['ID', <span className="mono">{type.id}</span>], ['Manufacturer', type.manufacturer], ['Part number', type.partNumber], ['Revision', type.revision], ['Ports', plural(type.ports.length, 'port')]]} />
          </Panel>
        )}
      </aside>
    </div>
  );
}

const orNone = (xs: string[]) => (xs.length ? list(xs) : 'None');

/** Everything that hangs on the device, so that nobody has to remember it. */
export function InventoryPanel({ base, device }: { base: Project; device: Device }) {
  const v = inventoryOf(base, device);
  const messages = (role: 'P' | 'S') => orNone(v.messages.filter((m) => m.role === role).map((m) => `${calledWithSource(base, m.message)}${m.buses.length ? ` on ${list(m.buses)}` : ', on no bus'}`));
  return (
    <Panel title={`What ${device.id} has now`} note={plural(v.connections.length, 'connection')}>
      <KeyValue rows={[
        ['Wired', orNone(v.connections.map((c) => `${c.end.name} to ${c.bus}`))], ['Free ports', orNone(v.free)],
        ['Publishes', messages('P')], ['Receiver of', messages('S')],
        ['Reads its inputs at', device.sampling?.rateHz ? `${device.sampling.rateHz} Hz` : <span className="warn">Not known</span>],
        ['Software mappings', v.mappings.length ? v.mappings.map((m) => `${m.signal} as ${m.variable}${m.where ? ` on ${m.where}` : ''}`).join(', ') : 'None'],
        ['Requirements', orNone(v.requirements)], ['Discretes', orNone(v.discretes)], ['Analog', orNone(v.channels)],
        ['Connectors', orNone(v.connectors.map((c) => `${c.ref} with ${plural(c.pins, 'pin')} in use`))],
      ]} />
    </Panel>
  );
}
