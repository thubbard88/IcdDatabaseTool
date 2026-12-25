import { another, hardwareOf, installable, lruField, nameOf, withInterface, type LruForm } from '../../lib/installLru';
import { definitionRevision } from '../../lib/instances/values';
import { list, plural } from '../../lib/routing';
import { controlId, Pick, Text } from '../guided/fields';
import { KeyValue, Panel } from '../ui';
import type { StepProps } from './InstallLru';

export function LrusStep({ at, draft, edit, editLru, problems }: StepProps) {
  const { p, d, own, type } = at;
  const types = hardwareOf(p, draft.revision);
  const add = () => {
    edit((x) => another(p, x));
    setTimeout(() => document.querySelector<HTMLElement>('[data-lru]:last-of-type input')?.focus());
  };
  const remove = (id: string) => {
    edit((x) => ({ ...x, lrus: x.lrus.filter((l) => l.id !== id).map((l) => ({ ...l, sources: Object.fromEntries(Object.entries(l.sources).filter(([, s]) => s.split(' ')[0] !== id)) })) }));
    setTimeout(() => document.getElementById(controlId('add-lru'))?.focus());
  };
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="Interface">
          <div className="as-form">
            <Pick field="revision" label="Install from" value={draft.revision} onChange={(revision) => edit((x) => withInterface(p, x, revision))} problems={problems} hint="Required">
              <option value="">Choose an interface</option>
              {installable(d).map((r) => <option key={r.id} value={r.id}>{r.name} {r.label}{r.state === 'working' ? ', working' : ''}</option>)}
            </Pick>
            <Pick
              field="typeId" label="Hardware" value={draft.typeId} problems={problems} hint="Required"
              // Other hardware has other ports, so what was wired is not carried over.
              onChange={(typeId) => edit((x) => ({ ...x, typeId, lrus: x.lrus.map((l) => ({ ...l, wires: {}, sends: {} })) }))}
            >
              <option value="">Choose the LRU type</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.revision ? `, revision ${t.revision}` : ''}</option>)}
            </Pick>
            <Pick field="subsystem" label="Subsystem, optional" value={draft.subsystem} onChange={(subsystem) => edit((x) => ({ ...x, subsystem }))} problems={problems}>
              <option value="">Not set</option>
              {p.subsystems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Pick>
            <Text field="group" label="Redundancy group, optional" value={draft.group} onChange={(group) => edit((x) => ({ ...x, group }))} problems={problems} hint="For example ADC. It only sorts and names" />
          </div>
        </Panel>
        <Panel title="LRUs" note={plural(draft.lrus.length, 'LRU')}>
          {draft.lrus.map((l, i) => <LruCard key={l.id} lru={l} index={i} group={draft.group.trim()} problems={problems} onChange={(part) => editLru(l.id, (x) => ({ ...x, ...part }))} onRemove={draft.lrus.length > 1 ? () => remove(l.id) : undefined} />)}
          <div className="as-gap"><button type="button" className="btn" id={controlId('add-lru')} onClick={add}>Add another LRU</button></div>
        </Panel>
      </div>
      <aside className="as-side" aria-label="About the interface">
        {own && (
          <Panel title={`${own.name} ${own.label}`} note={own.state === 'working' ? 'Working revision' : 'Released'}>
            <KeyValue rows={[
              ['Sends', list(own.outputs.map((o) => `${definitionRevision(d, o.definition)?.name ?? o.id}${o.required ? '' : ' (optional)'}`)) || 'Nothing'],
              ['Needs', list(own.inputs.map((x) => `${x.name}${x.required ? '' : ' (optional)'}`)) || 'Nothing'],
              ['Hardware', type?.name],
              ['Installed as', list(p.devices.filter((x) => x.interfaceRevision === own.id).map((x) => x.id)) || 'None yet'],
            ]} />
            {own.state === 'working' && <p className="as-hint as-gap">It is not released, so it can still change. The LRUs then change with it.</p>}
          </Panel>
        )}
      </aside>
    </div>
  );
}

function LruCard({ lru: l, index, group, problems, onChange, onRemove }: { lru: LruForm; index: number; group: string; problems: StepProps['problems']; onChange: (part: Partial<LruForm>) => void; onRemove?: () => void }) {
  const name = nameOf(l, index);
  return (
    <section className="as-route as-gap" aria-label={name} data-lru>
      <div className="as-route-head">
        <h3>{name}</h3><span className="mono muted">{l.id}</span><span style={{ flex: '1 1 0' }} />
        {onRemove && <button type="button" className="btn" aria-label={`Remove ${name}`} onClick={onRemove}>Remove</button>}
      </div>
      <div className="as-form">
        <Text field={lruField(l, 'name')} label="Name" value={l.name} onChange={(v) => onChange({ name: v })} problems={problems} hint="Required. For example ADC-L" />
        <Text field={lruField(l, 'title')} label="What it is" value={l.title} onChange={(title) => onChange({ title })} problems={problems} hint="Required" />
        {group && <Text field={lruField(l, 'channel')} label={`Channel of ${group}`} value={l.channel} onChange={(channel) => onChange({ channel })} problems={problems} hint="Required. For example L" />}
      </div>
    </section>
  );
}
