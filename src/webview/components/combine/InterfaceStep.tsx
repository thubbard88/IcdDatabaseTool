import { inputSlotsOf, notReading, slotsOf, withSetting, without } from '../../lib/combine';
import { deviceName, deviceOf, interfaceRevision, messageOf, SETTINGS } from '../../../core/instances/values';
import { list } from '../../../core/routing';
import { Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './Combine';
import { SETTING, SETTING_NOTE } from './words';

export function InterfaceStep({ d, draft, plan, edit, problems }: StepProps) {
  const pin = interfaceRevision(d, deviceOf(d, draft.model)?.interfaceRevision);
  const model = deviceName(d, draft.model);
  if (pin) {
    return (
      <Panel title={`${pin.name} ${pin.label}`} note={pin.state === 'released' ? 'Released' : 'Working'}>
        <p>{model} has this description already, and the others get the same. What an LRU may set for itself is decided there. It only gains what the others need.</p>
      </Panel>
    );
  }
  const names = (ids: string[]) => list(ids.map((id) => deviceName(d, id)));
  const need = (key: string, name: string, lacking: string[]) => (
    <label className="as-check">
      <input type="checkbox" aria-label={`Every LRU needs ${name}`} disabled={lacking.length > 0} checked={!lacking.length && !draft.optional.includes(key)} onChange={(e) => edit((x) => ({ ...x, optional: e.target.checked ? x.optional.filter((y) => y !== key) : [...x.optional, key] }))} />
      <span>{lacking.length ? `Optional: ${names(lacking)} ${lacking.length === 1 ? 'does' : 'do'} without` : 'Required'}</span>
    </label>
  );
  const users = (key: string, what: string) => {
    const found = plan.compared.find((x) => x.slot.key === key)?.comparison.differences.filter((y) => y.outcome === 'set here' && y.what === what) ?? [];
    return names([...new Set(found.flatMap((y) => messageOf(d, y.message)?.publisher ?? []))]);
  };
  const [slots, inputs] = [slotsOf(d, draft), inputSlotsOf(d, draft)];
  return (
    <div className="as-body">
      <Panel title="Description" note="Made from what the first LRU sends and reads">
        <div className="as-form">
          <Text field="name" label="Name" value={draft.name} placeholder="ADC-500 air data" onChange={(name) => edit((x) => ({ ...x, name }))} problems={problems} />
          <Text field="label" label="Label of its first revision" value={draft.label} onChange={(label) => edit((x) => ({ ...x, label }))} problems={problems} hint="It stays a working revision until you release it." />
        </div>
      </Panel>
      <Panel title="What it sends">
        <p style={{ fontSize: 13 }}>Tick what an installation may set for itself. The rest is edited once, for all of them.</p>
        <div className="scroll-x as-gap">
          <table className="t" aria-label="Outputs">
            <thead><tr><th scope="col">Message</th>{SETTINGS.map((s) => <th key={s} scope="col" title={SETTING_NOTE[s]}>Own {SETTING[s]}</th>)}<th scope="col">Every LRU has it</th></tr></thead>
            <tbody>
              {slots.map((s) => (
                <tr key={s.key}>
                  <th scope="row" className="long">{s.name}</th>
                  {SETTINGS.map((x) => {
                    const by = users(s.key, x === 'rate' ? 'rateHz' : x);
                    return <td key={x}><label className="as-check"><input type="checkbox" aria-label={`Each LRU may set the ${SETTING[x]} of ${s.name}`} checked={(draft.settings[s.key] ?? []).includes(x)} onChange={(e) => edit((y) => withSetting(y, s.key, x, e.target.checked))} /><span className="as-hint">{by && `Used by ${by}`}</span></label></td>;
                  })}
                  <td>{need(s.key, s.name, without(draft, s.key))}</td>
                </tr>
              ))}
              {!slots.length && <tr><td colSpan={5} className="muted">{model} sends nothing.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
      {inputs.length > 0 && <Panel title="What it reads"><div className="stack">{inputs.map((i) => <div key={i.key}><h3>{i.name}</h3>{need(i.key, i.name, notReading(d, draft, i))}</div>)}</div></Panel>}
    </div>
  );
}
