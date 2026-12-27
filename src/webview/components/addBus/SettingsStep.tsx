import { nameOfBus, settingField, withProtocol } from '../../lib/addBus';
import { busProtocols, defaultsOf, valueOf } from '../../../core/protocols';
import { Go } from '../../lib/router';
import { Pick, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './AddBus';

export function SettingsStep({ base, draft, edit, problems }: StepProps) {
  const settings = valueOf(defaultsOf(draft.protocol))?.settings ?? [];
  const protocols = busProtocols();
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="The bus">
          <div className="as-form">
            <Pick field="protocol" label="Protocol" value={draft.protocol} problems={problems} onChange={(protocol) => edit((d) => withProtocol(base, d, protocol))}>
              {protocols.map((x) => <option key={x}>{x}</option>)}{!protocols.includes(draft.protocol) && <option value={draft.protocol}>{draft.protocol} (not known)</option>}
            </Pick>
            <Text field="name" label="Name" value={draft.name} onChange={(name) => edit((d) => ({ ...d, name, named: name.trim() !== '' }))} problems={problems} hint="It can be renamed later" />
          </div>
          <p className="as-hint as-gap">Another kind of bus is defined under Bus types on <Go to="buses">Connections</Go>. This draft is kept meanwhile.</p>
        </Panel>
        <Panel title={`Settings of ${draft.protocol}`} note="The usual values, to be confirmed">
          <div className="as-form">
            {settings.map((s) => (
              <Text key={s.label} field={settingField(s.label)} label={s.label} value={draft.settings[s.label] ?? ''} problems={problems} onChange={(v) => edit((d) => ({ ...d, settings: { ...d.settings, [s.label]: v } }))} />
            ))}
          </div>
          <p className="as-hint as-gap">Leave blank what is not known. It is then stored as not set, and figures that rest on it are not worked out.</p>
        </Panel>
      </div>
      <aside className="as-side" aria-label="About the settings">
        <Panel title="What each setting does">
          <div className="stack">{settings.map((s) => <details key={s.label}><summary>{s.label}</summary><p style={{ fontSize: 13 }}>{s.help.text}</p><p className="as-hint">{s.help.changes}</p></details>)}</div>
          <p className="as-hint as-gap">{nameOfBus(draft) || 'The bus'} will be <span className="mono">{draft.id}</span>. It is marked provisional until you clear that on Connections.</p>
        </Panel>
      </aside>
    </div>
  );
}
