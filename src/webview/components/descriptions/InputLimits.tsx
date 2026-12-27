import type { InstanceDesign, InterfaceInput } from '../../../core/instances/types';
import { definitionRevision } from '../../../core/instances/values';
import { isNumeric } from '../../../core/newSignal';
import { takesWords } from '../../lib/descriptions/entry';
import type { PortType } from '../../../core/model/types';

/** What the unit itself needs of an input, by its own document. Closed until somebody states one. */
export function InputLimits({ design, value: x, ports, onChange }: { design: InstanceDesign; value: InterfaceInput; ports: PortType[]; onChange: (x: InterfaceInput) => void }) {
  const set = (key: 'minRateHz' | 'timeoutMs', text: string) => {
    const { [key]: _old, ...rest } = x;
    onChange(text === '' ? rest : { ...rest, [key]: Number(text) });
  };
  const step = (signalId: string, text: string) => {
    const { resolution = [], ...rest } = x;
    const all = [...resolution.filter((y) => y.signalId !== signalId), ...(text === '' ? [] : [{ signalId, value: Number(text) }])];
    onChange(all.length ? { ...rest, resolution: all } : rest);
  };
  const strap = (on: boolean) => { const { configurable: _old, ...rest } = x; onChange(on ? { ...rest, configurable: ['address'] } : rest); };
  const ids = [...new Set(x.accepts.flatMap((id) => definitionRevision(design, id)?.signalIds ?? []))];
  const signals = ids.flatMap((id) => { const s = design.signals.find((y) => y.id === id); return s && isNumeric(s.type) ? [s] : []; });
  // A label is the same for every unit.
  const at = ports.filter((p) => x.ports.includes(p.id));
  const strappable = !!x.configurable?.length || !at.length || !at.every(takesWords);
  const box = (label: string, value: number | undefined, to: (text: string) => void) => (
    <label key={label} className="field"><span>{label}</span><input type="number" min="0" step="any" value={value ?? ''} onChange={(e) => to(e.target.value)} /></label>
  );
  return (
    <details>
      <summary>More</summary>
      <div className="stack">
        <div className="row">
          {box('Slowest rate it needs (Hz)', x.minRateHz, (t) => set('minRateHz', t))}
          {box('Times out after (ms)', x.timeoutMs, (t) => set('timeoutMs', t))}
          {signals.map((s) => box(`Step of ${s.name} that is enough${s.unit ? ` (${s.unit})` : ''}`, x.resolution?.find((y) => y.signalId === s.id)?.value, (t) => step(s.id, t)))}
        </div>
        {strappable && <label className="inst-tick"><input type="checkbox" checked={!!x.configurable?.includes('address')} onChange={(e) => strap(e.target.checked)} /><span>ID set on each unit</span></label>}
      </div>
    </details>
  );
}
