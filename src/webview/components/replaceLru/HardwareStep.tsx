import { NEW_TYPE, typeOfDraft } from '../../lib/addLru';
import { typeOf } from '../../../core/ports';
import { deviceOf, withTypeCopy, type StepId } from '../../lib/replaceLru';
import { interfaceFit } from '../../../core/replaceInterface';
import { PortCards, PortList } from '../addLru/PortsStep';
import { Panel } from '../ui';
import { InterfacePanel } from './InterfacePanel';
import type { StepProps } from './ReplaceLru';

export function HardwareStep({ base, draft, edit, problems, go }: StepProps & { go: (step: StepId) => void }) {
  const old = deviceOf(base, draft);
  const oldType = old && typeOf(base, old);
  const type = typeOfDraft(base, draft);
  if (!type) return <p className="callout warn">Choose the replacement hardware in step 1 first.</p>;
  const fit = old && interfaceFit(base, draft.old, type);
  return (
    <div className="as-body">
      {draft.typeId === NEW_TYPE
        ? <PortCards name={draft.type.name} ports={draft.ports} problems={problems} onChange={(change) => edit((d) => ({ ...d, ports: change(d.ports) }))} />
        : (
          <Panel title={`Ports of ${type.name}`} note="The replacement">
            <PortList ports={type.ports} />
            <p className="as-hint as-gap">Does this hardware differ? The type is used as it is, because other LRUs can share it.</p>
            <button type="button" className="btn" style={{ marginTop: 6 }} onClick={() => { edit((d) => withTypeCopy(d, type)); go(1); }}>Define a new type from this one</button>
          </Panel>
        )}
      {old && fit && <InterfacePanel fit={fit} device={old.id} ports />}
      <Panel title={oldType ? `Ports of ${oldType.name}` : `Ports of ${old?.id ?? 'the old hardware'}`} note="Now">
        {oldType ? <PortList ports={oldType.ports} /> : <p className="muted">{old?.id} has no LRU type, so what its ports can do was never defined.</p>}
      </Panel>
    </div>
  );
}
