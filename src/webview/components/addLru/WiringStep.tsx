import { useMemo } from 'react';
import { hasRates, portChoices, timingInputs, wireField, type LruDraft, type PortChoice } from '../../lib/addLru';
import { carriesChannels, carriesLevels } from '../../lib/protocols';
import { list, plural } from '../../lib/routing';
import { samplingMethods } from '../../lib/sampling';
import { Pick, Text } from '../guided/fields';
import { KeyValue, Panel } from '../ui';
import type { StepProps } from './AddLru';

/** The inputs of the delay, with those nobody knows said as such. */
export function TimingInputs({ base, draft }: { base: StepProps['base']; draft: LruDraft }) {
  const inputs = timingInputs(base, draft);
  return (
    <>
      <KeyValue rows={inputs.map((x) => [x.label, x.known ? x.value : <span className="warn">{x.value}</span>])} />
      {!inputs[0].known && <p className="warn as-gap" style={{ fontSize: 13 }}>Without the read rate, the delay of anything this LRU receives stays incomplete. It is never counted as zero or as a pass.</p>}
      <p className="as-hint as-gap">Processing time inside the LRU is not part of any delay in the workbench.</p>
    </>
  );
}

export function WiringStep({ base, draft, edit, problems }: StepProps) {
  const set = (part: Partial<LruDraft['sampling']>) => edit((d) => ({ ...d, sampling: { ...d.sampling, ...part } }));
  const choices = useMemo(() => portChoices(base, draft), [base, draft]);
  const wire = (key: string, bus: string) => edit((d) => { const { [key]: _was, ...wires } = d.wires; return { ...d, wires: bus ? { ...wires, [key]: bus } : wires }; });
  const wired = choices.filter((x) => x.chosen).length;
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="How it reads its inputs">
          <div className="as-form">
            <Text numeric field="rateHz" label="Reads its inputs at, Hz" value={draft.sampling.rateHz} onChange={(rateHz) => set({ rateHz })} problems={problems} hint="Leave blank if it is not known" />
            <Pick field="method" label="Sampling method" value={draft.sampling.method} onChange={(method) => set({ method })} problems={problems}>
              <option value="">Not chosen, the default is used</option>
              {samplingMethods(base).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </Pick>
          </div>
        </Panel>
        <Panel title="Wiring, optional" note={`${wired} of ${plural(choices.length, 'port')} wired`}>
          <p style={{ fontSize: 13 }}>Only this device is wired. Ports that are left free can be wired at any time.</p>
          {choices.map((x) => <PortWire key={x.key} choice={x} problems={problems} onWire={(bus) => wire(x.key, bus)} />)}
        </Panel>
      </div>
      <aside className="as-side" aria-label="About sampling and wiring">
        <Panel title="Timing inputs"><TimingInputs base={base} draft={draft} /></Panel>
      </aside>
    </div>
  );
}

function PortWire({ choice: x, problems, onWire }: { choice: PortChoice; problems: StepProps['problems']; onWire: (bus: string) => void }) {
  const { port } = x;
  const possible = x.buses.filter((b) => !b.why);
  const ruledOut = x.buses.filter((b) => b.why);
  const facts = [port.protocol, port.variant, port.direction ?? 'direction not defined'].filter(Boolean).join(', ');
  return (
    <section className="as-route as-gap" aria-label={`Wiring of ${port.id}`}>
      <div className="as-route-head"><h3>{port.id}</h3><span className="muted">{facts}</span></div>
      {!hasRates(port.protocol) ? (
        <p className="muted">{carriesLevels({ protocol: port.protocol }) ? 'It stays free here. A discrete line is wired on Discretes.' : carriesChannels({ protocol: port.protocol }) ? 'It stays free here. An analog link is wired on Analog I/O.' : `It stays free. ${port.protocol} is not known here.`}</p>
      ) : (possible.length > 0 || x.chosen) ? (
        <Pick field={wireField(x.key)} label={`Wire ${port.id} to`} value={x.chosen} onChange={onWire} problems={problems}>
          <option value="">Leave it free</option>
          {possible.map((b) => <option key={b.bus} value={b.bus}>{b.bus}</option>)}
          {x.chosen && !possible.some((b) => b.bus === x.chosen) && <option value={x.chosen}>{x.chosen} (not possible)</option>}
        </Pick>
      ) : <p className="muted">It stays free. {x.buses.length ? 'No bus in the project can take it.' : `The project has no ${port.protocol} bus.`}</p>}
      {x.chosen && x.open.length > 0 && <p className="warn">Not confirmed: {list(x.open)} of {port.id} {x.open.length === 1 && x.open[0] !== 'supported rates' ? 'is' : 'are'} not defined.</p>}
      {ruledOut.length > 0 && (
        <details>
          <summary>{plural(ruledOut.length, 'bus', 'buses')} ruled out</summary>
          <ul className="as-list">{ruledOut.map((b) => <li key={b.bus}><strong>{b.bus}</strong>: {b.why}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
