import { useMemo, useState, type ReactNode } from 'react';
import { chartFaults } from '../../../core/blocks/chart/faults';
import { chartOf } from '../../../core/blocks/chart/record';
import { startChart, stepChart, type ChartMemory, type PortValue, type PortValues } from '../../../core/blocks/chart/step';
import type { ChartPort } from '../../../core/blocks/chart/types';
import { kindOf } from '../../../core/blocks/chart/values';
import type { NumberType } from '../../../core/blocks/logic/basics';
import { numberIn, type Held } from '../../../core/blocks/logic/values';
import { stepTimeOf } from '../../../core/blocks/order';
import type { Project, SoftwareBlock } from '../../../core/model/types';
import { Panel } from '../ui';

/** Runs the chart step by step with the reference interpreter of core/blocks/chart/step.ts, and with nothing of its own. */

const SPECIAL: Record<string, number> = { nan: NaN, inf: Infinity, '-inf': -Infinity };

/** What was typed for an in port, as its type holds it. */
export function inputValue(port: ChartPort, text: string | undefined): Held {
  if (kindOf(port) === 'boolean') return { value: text === 'true' };
  if (port.enumeration) {
    const chosen = port.enumeration.values.find((v) => v.id === text) ?? [...port.enumeration.values].sort((a, b) => Number(a.number) - Number(b.number))[0];
    return chosen ? numberIn(port.type as NumberType, chosen.number) : { why: 'The enumeration has no value.' };
  }
  const typed = (text ?? '0').trim();
  if (port.type.startsWith('float') && Object.hasOwn(SPECIAL, typed.toLowerCase())) return { value: SPECIAL[typed.toLowerCase()] };
  return numberIn(port.type as NumberType, typed);
}

function shown(port: ChartPort, value: PortValue | undefined): string {
  if (value === undefined) return '';
  const named = port.enumeration?.values.find((v) => { const held = numberIn(port.type as NumberType, v.number); return 'value' in held && held.value === value; });
  return named ? `${port.enumeration!.name}::${named.name}` : String(value);
}

interface Row { step: number; inputs: PortValues; leaf: string; outputs: PortValues }
interface Run { block: SoftwareBlock; dt: number | undefined; types: Project['blockTypes']; typed: Record<string, string>; memory?: ChartMemory; rows: Row[]; why?: string; restarted?: boolean }

export function useTryIt(p: Project, block: SoftwareBlock): { panel: ReactNode; lit: ReadonlySet<string> } {
  const chart = useMemo(() => chartOf(p, block.id), [p.blocks, p.blockTypes, block.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const dt = stepTimeOf(p, block.id);
  const stops = useMemo(() => chartFaults(chart, dt).filter((f) => f.stops), [chart, dt]);
  const [kept, setRun] = useState<Run>();
  // A run belongs to the chart as it was, and to its step time, which an outer block can give (R22). After a change it starts again, with what was typed.
  const same = kept && kept.block === block && kept.dt === dt && kept.types === p.blockTypes;
  const run: Run = same ? kept : { block, dt, types: p.blockTypes, typed: kept?.typed ?? {}, rows: [], restarted: !!kept?.rows.length };
  const ins = chart.ports.filter((x) => x.direction === 'in' && kindOf(x)).sort((a, b) => (a.name < b.name ? -1 : 1));
  const outs = chart.ports.filter((x) => x.direction === 'out').sort((a, b) => (a.name < b.name ? -1 : 1));
  const name = (id: string) => chart.states.find((s) => s.id === id)?.name ?? '';

  const step = () => {
    const inputs: PortValues = {};
    for (const port of ins) {
      const held = inputValue(port, run.typed[port.name]);
      if ('why' in held) { setRun({ ...run, why: `${port.name}: ${held.why}` }); return; }
      inputs[port.name] = held.value;
    }
    try {
      const { memory, outputs } = stepChart(chart, run.memory ?? startChart(chart), inputs, dt!);
      const row = { step: (run.rows.at(-1)?.step ?? 0) + 1, inputs, leaf: name(memory.active.at(-1)!), outputs };
      setRun({ ...run, memory, rows: [...run.rows.slice(-19), row], why: undefined, restarted: false });
    } catch (e) {
      setRun({ ...run, why: (e as Error).message });
    }
  };
  const type = (port: string, text: string) => setRun({ ...run, typed: { ...run.typed, [port]: text }, why: undefined });
  const last = run.rows.at(-1);

  const panel = (
    <section aria-label="Try it">
      <Panel title="Try it">
        <div className="ct-form">
          <p className="ct-note secondary">This runs the reference of the chart, not the generated code. It changes nothing in the project.</p>
          {dt === undefined ? <p className="ct-note">The block has no rate, so there is no step time. Give the block a rate.</p>
            : stops.length ? (
              <div>
                <p className="ct-note">The chart cannot run as it is:</p>
                <ul>{stops.map((f) => <li key={f.text}>{f.text}</li>)}</ul>
              </div>
            ) : (
              <>
                <p className="ct-note secondary">One step is {Number((dt * 1000).toPrecision(6))} ms. The first step only enters: no transition is taken.</p>
                {ins.map((port) => (kindOf(port) === 'boolean' ? (
                  <label key={port.name} className="bk-check"><input type="checkbox" checked={run.typed[port.name] === 'true'} onChange={(e) => type(port.name, String(e.target.checked))} /> {port.name}</label>
                ) : (
                  <label key={port.name}><span>{port.name}{port.unit ? `, in ${port.unit}` : ''}</span>
                    {port.enumeration
                      ? <select value={run.typed[port.name] ?? ''} onChange={(e) => type(port.name, e.target.value)}>{[...port.enumeration.values].sort((a, b) => Number(a.number) - Number(b.number)).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
                      : <input value={run.typed[port.name] ?? '0'} spellCheck={false} onChange={(e) => type(port.name, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') step(); }} />}
                  </label>
                )))}
                <div className="row">
                  <button type="button" className="btn primary" onClick={step}>Step</button>
                  <button type="button" className="btn" disabled={!run.rows.length} onClick={() => setRun({ ...run, memory: undefined, rows: [], why: undefined, restarted: false })}>Start again</button>
                </div>
                {run.restarted && <p className="ct-note" role="status">The chart or its rate changed, so the run starts again.</p>}
                {run.why && <p className="bk-why" role="alert">{run.why}</p>}
                <p className="ct-note" role="status">{last ? `Step ${last.step}. Active: ${run.memory!.active.map(name).join(' › ')}.` : 'No step yet.'}</p>
                {run.rows.length > 0 && (
                  <div className="scroll-x">
                    <table className="t ct-run" aria-label="Steps of the run">
                      <thead><tr><th scope="col">Step</th>{ins.map((x) => <th key={x.name} scope="col">{x.name}</th>)}<th scope="col">Active state</th>{outs.map((x) => <th key={x.name} scope="col">{x.name}</th>)}</tr></thead>
                      <tbody>
                        {[...run.rows].reverse().map((r) => (
                          <tr key={r.step}><th scope="row">{r.step}</th>{ins.map((x) => <td key={x.name}>{shown(x, r.inputs[x.name])}</td>)}<td>{r.leaf}</td>{outs.map((x) => <td key={x.name}>{shown(x, r.outputs[x.name])}</td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
        </div>
      </Panel>
    </section>
  );
  return { panel, lit: new Set(run.memory?.active ?? []) };
}
