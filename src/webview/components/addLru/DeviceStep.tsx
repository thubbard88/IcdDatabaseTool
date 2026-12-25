import { NEW_TYPE, typeOfDraft, type LruDraft } from '../../lib/addLru';
import { lruGuide } from '../../lib/addLruSession';
import { NEW_SUBSYSTEM } from '../../lib/editMessage';
import { canInstall, interfacesOf } from '../../lib/installLru';
import { beginInstall } from '../../lib/installLruSession';
import { list, plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import { Pick, Text } from '../guided/fields';
import { KeyValue, Panel } from '../ui';
import type { StepProps } from './AddLru';

/** Devices named in a list. The rest are counted. */
const NAMED = 8;
export const someOf = (ids: string[]) => (ids.length > NAMED ? `${ids.slice(0, NAMED).join(', ')} and ${ids.length - NAMED} more` : ids.join(', '));

/** What a new type is called. */
export function TypeFields({ type, onChange, problems }: { type: LruDraft['type']; onChange: (part: Partial<LruDraft['type']>) => void; problems: StepProps['problems'] }) {
  return (
    <>
      <Text field="type-name" label="Type name" value={type.name} onChange={(name) => onChange({ name })} problems={problems} hint="For example ADC 3000" />
      <Text field="type-manufacturer" label="Manufacturer, optional" value={type.manufacturer} onChange={(manufacturer) => onChange({ manufacturer })} problems={problems} />
      <Text field="type-partNumber" label="Part number, if known" value={type.partNumber} onChange={(partNumber) => onChange({ partNumber })} problems={problems} />
      <Text field="type-revision" label="Revision, optional" value={type.revision} onChange={(revision) => onChange({ revision })} problems={problems} />
    </>
  );
}

export function DeviceStep({ base, draft, edit, problems }: StepProps) {
  const f = draft.device;
  const set = (part: Partial<LruDraft['device']>) => edit((d) => ({ ...d, device: { ...d.device, ...part } }));
  const setType = (part: Partial<LruDraft['type']>) => edit((d) => ({ ...d, type: { ...d.type, ...part } }));
  const { project, opening, source } = useProject();
  // What was typed goes along, so nothing of this draft is lost but the hardware, which the interface says.
  const install = (revision?: string) => {
    const origin = lruGuide.current()?.origin ?? { screen: 'devices' as const };
    lruGuide.end();
    beginInstall(project, { opening, folder: source.folder }, origin, { name: f.name, title: f.title, ...(revision ? { revision } : {}) });
  };
  const types = base.deviceTypes ?? [];
  const isNew = draft.typeId === NEW_TYPE;
  const type = isNew ? undefined : typeOfDraft(base, draft);
  const offered = type ? interfacesOf(base, type.id) : [];
  const installed = type ? base.devices.filter((d) => d.typeId === type.id).map((d) => d.id) : [];
  return (
    <div className="as-body two">
      <div className="as-main">
        {!lruGuide.current()?.caller && canInstall(base) && (
          <div className="callout" role="note">
            <p>This project has interfaces. From one of them you can install several LRUs at once, with what each sends and reads.</p>
            <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => install()}>Install from an interface</button>
          </div>
        )}
        <Panel title="This device">
          <div className="as-form">
            <Text field="name" label="Name" value={f.name} onChange={(name) => set({ name })} problems={problems} hint="For example ADC-2" />
            <Text field="title" label="What it is" value={f.title} onChange={(title) => set({ title })} problems={problems} hint="For example: air data computer, right side" />
            <Pick field="subsystem" label="Subsystem, optional" value={f.subsystem} onChange={(subsystem) => set({ subsystem })} problems={problems}>
              <option value="">Not set</option>
              {base.subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value={NEW_SUBSYSTEM}>New subsystem</option>
            </Pick>
            {f.subsystem === NEW_SUBSYSTEM && <Text field="newSubsystem" label="Name of the new subsystem" value={f.newSubsystem} onChange={(newSubsystem) => set({ newSubsystem })} problems={problems} />}
          </div>
        </Panel>
        <Panel title="LRU type" note="Hardware, defined once and installed as often as needed">
          <div className="as-form">
            <Pick
              field="typeId" label="Hardware it is" value={draft.typeId} problems={problems}
              // Another type has other ports, so what was wired is not carried over.
              onChange={(typeId) => edit((d) => ({ ...d, typeId, wires: {} }))}
            >
              <option value="">Choose a type</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.revision ? `, revision ${t.revision}` : ''}</option>)}
              <option value={NEW_TYPE}>New type</option>
            </Pick>
            {type && offered.length > 0 && (
              <div className="callout" role="note" style={{ gridColumn: '1 / -1' }}>
                <p>{type.name} has the {offered.length === 1 ? 'interface' : 'interfaces'} {list(offered.map((r) => r.name))}. Without {offered.length === 1 ? 'it' : 'one'} this LRU sends nothing until you add messages by hand.</p>
                {!lruGuide.current()?.caller && <div className="row" style={{ marginTop: 8 }}>{offered.map((r) => <button key={r.id} type="button" className="btn" onClick={() => install(r.id)}>Install from {r.name}</button>)}</div>}
              </div>
            )}
            {isNew && <TypeFields type={draft.type} onChange={setType} problems={problems} />}
            {type && !type.partNumber && <Text field="hardwarePart" label="Part number of this device, if known" value={f.hardwarePart} onChange={(hardwarePart) => set({ hardwarePart })} problems={problems} hint="The type gives none. It is kept on this device only" />}
          </div>
        </Panel>
      </div>
      <aside className="as-side" aria-label="About this LRU">
        {type && (
          <Panel title={type.name}>
            <KeyValue rows={[
              ['ID', <span className="mono">{type.id}</span>], ['Manufacturer', type.manufacturer], ['Part number', type.partNumber], ['Revision', type.revision],
              ['Ports', plural(type.ports.length, 'port')], ['Installed as', someOf(installed) || 'None yet'],
            ]} />
            <p className="as-hint as-gap">Used as it is. {installed.length ? 'The devices listed here do not change.' : 'Nothing about it changes.'}</p>
          </Panel>
        )}
        <Panel title="Device and type">
          <p style={{ fontSize: 13 }}>The type says what the hardware is and what its ports can do. The device is one of them in this aircraft, with its own name, wiring and sampling.</p>
          <p className="as-hint as-gap">The device will be <span className="mono">{draft.ids.device}</span>{isNew && <>, and the new type <span className="mono">{draft.ids.type}</span></>}. These IDs stay when a name changes.</p>
        </Panel>
      </aside>
    </div>
  );
}
