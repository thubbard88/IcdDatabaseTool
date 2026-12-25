import { calledInIds, tag } from '../../../storage/requirementCodes';
import type { ReactNode } from 'react';
import { IDENTITY_FIELDS, POWER_FIELDS, setDevicePower, setDeviceSubsystem, setDeviceText, setDeviceTitle, type DeviceText } from '../../lib/deviceEdit';
import { typeOf } from '../../lib/ports';
import { useProject } from '../../model/store';
import type { Device } from '../../model/types';
import { Panel } from '../ui';
import { Owner } from '../installed/Owner';
import { Editing } from '../readOnly/Editing';

function Text({ label, value, hint, onChange, mark }: { label: string; value?: string; hint?: string; onChange: (text: string) => void; /** Who owns it, shown under the box. */ mark?: ReactNode }) {
  return (
    <label className="field">
      <span>{label}{hint ? `, for example ${hint}` : ''}</span>
      <input type="text" autoComplete="off" aria-label={label} placeholder="Not set" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
      {mark}
    </label>
  );
}

function Fixed({ label, children, mark }: { label: string; children: ReactNode; mark?: ReactNode }) {
  return <div className="field"><span>{label}</span><div className="readonly">{children}</div>{mark}</div>;
}

/** Who made it and what it is. What the LRU type says holds for every installation, so it is shown here and changed there. */
export function IdentityPanel({ device, owned = false }: { device: Device; /** It is installed from a description, so each field says who owns it. */ owned?: boolean }) {
  const { project, update } = useProject();
  const type = typeOf(project, device);
  const fromType: Partial<Record<DeviceText, string>> = { supplier: type?.manufacturer?.trim() || undefined, hardwarePart: type?.partNumber?.trim() || undefined };
  const here = owned && <Owner by="installation" />;
  return (
    <Editing>
    <Panel title="Identity">
      <div className="stack">
        <div>
          <Fixed label="Name" mark={here}><span className="mono">{device.id}</span></Fixed>
          <p className="muted" style={{ marginTop: 4, fontSize: 13 }}>{device.uid && <span className="mono">{device.uid}</span>}{device.uid ? '. ' : ''}{project.requirementIds && calledInIds(project, device) !== tag(device.id) ? `IDs of requirements call it ${calledInIds(project, device)}. That stays, whatever its name is.` : !project.requirementIds && device.code && device.code !== device.id ? `IDs of requirements call it ${device.code}, its first name.` : 'Rename it at the top of its page.'}</p>
        </div>
        <Text label="Title" mark={here} value={device.title} onChange={(text) => update((p) => setDeviceTitle(p, device.id, text))} />
        <label className="field">
          <span>Subsystem</span>
          <select value={device.subsystemId ?? ''} onChange={(e) => update((p) => setDeviceSubsystem(p, device.id, e.target.value))}>
            <option value="">Not set</option>
            {device.subsystemId && !project.subsystems.some((s) => s.id === device.subsystemId) && <option value={device.subsystemId}>{device.subsystemId} (does not exist)</option>}
            {project.subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {here}
        </label>
        {IDENTITY_FIELDS.map(([field, label]) => {
          const given = fromType[field];
          const own = device[field];
          if (!given) return <Text key={field} mark={here} label={label} value={own} hint={field === 'assuranceLevel' ? 'DAL A' : undefined} onChange={(text) => update((p) => setDeviceText(p, device.id, field, text))} />;
          return (
            <div key={field}>
              <Fixed label={`${label}, from the LRU type`} mark={owned && <Owner by="inherited" />}>{given}</Fixed>
              {own && own !== given && (
                <p className="warn" style={{ marginTop: 4, fontSize: 13 }}>
                  {own} is recorded on the LRU itself and is not used.{' '}
                  <button type="button" className="btn" style={{ minHeight: 28, padding: '2px 10px' }} aria-label={`Clear the ${label.toLowerCase()} on the LRU`} onClick={() => update((p) => setDeviceText(p, device.id, field, ''))}>Clear it</button>
                </p>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
    </Editing>
  );
}

export function PowerPanel({ device, note }: { device: Device; note?: ReactNode }) {
  const { update } = useProject();
  return (
    <Editing>
    <Panel title="Power" note={note}>
      <div className="stack">
        {POWER_FIELDS.map(([field, label, hint]) => (
          <Text key={field} label={label} hint={hint} value={device.power?.[field]} onChange={(text) => update((p) => setDevicePower(p, device.id, field, text))} />
        ))}
      </div>
    </Panel>
    </Editing>
  );
}
