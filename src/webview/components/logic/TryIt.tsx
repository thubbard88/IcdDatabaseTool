import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { startLogic, stepElements, type LogicMemory } from '../../../core/blocks/logic/evaluate';
import { typedValue } from '../../../core/blocks/logic/rows';
import type { DataType, Logic, Source, Value } from '../../../core/blocks/logic/types';
import { isEnumeration } from '../../../core/blocks/logic/values';
import { valueText } from './words';

/**
 * Runs a logic diagram step by step, by the evaluator of the core (stepLogic and stepElements). It computes nothing itself.
 */

export const REFERENCE = 'This runs the reference in the workbench, not the generated code.';

/** One row: a port or an element by its name, what it is, and the type with the unit of its value. */
export interface Shown { label: string; source: Source; shape: DataType | undefined; what?: string; type?: string }

/** A longer vector is not filled in to begin with. */
const FILLED = 64;
const begins = ({ base, length = 1 }: DataType): string => {
  const one = isEnumeration(base) ? base.values[0]?.name ?? '0' : base === 'boolean' ? 'false' : '0';
  return length > FILLED ? '' : Array.from({ length }, () => one).join(', ');
};

function Input({ name, type, text, onText }: { name: string; type: DataType; text: string; onText: (text: string) => void }) {
  if (type.base === 'boolean' && type.length === undefined) {
    return <label className="bk-check"><input type="checkbox" checked={text === 'true' || text === '1'} onChange={(e) => onText(String(e.target.checked))} /> {name}</label>;
  }
  if (isEnumeration(type.base) && type.length === undefined) {
    return <label>{name}<select value={text} onChange={(e) => onText(e.target.value)}>{type.base.values.map((v) => <option key={v.id}>{v.name}</option>)}</select></label>;
  }
  return <label>{name}{type.length === undefined ? '' : ` (${type.length} values with commas)`}<input value={text} onChange={(e) => onText(e.target.value)} /></label>;
}

interface Ran { of: Logic; dt: number | undefined; memory?: LogicMemory; step: number; values: readonly string[] }

export function TryIt({ logic, dt, shows, filled, onValues, children }: {
  logic: Logic;
  /** The time of a step. Undefined where there is none, and then no time is said. */
  dt: number | undefined;
  shows: readonly Shown[];
  /** What to put into the in ports, by port ID. A new object fills the fields again. */
  filled?: Readonly<Record<string, string>>;
  /** What each source gave at the last step, by its ID, or nothing before a step. */
  onValues?: (values: ReadonlyMap<string, string> | undefined) => void;
  children?: ReactNode;
}) {
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [was, setWas] = useState(filled);
  if (was !== filled) { setWas(filled); setTexts({ ...filled }); }
  const [ran, setRan] = useState<Ran>();
  const [why, setWhy] = useState<string>();
  // The memory belongs to one diagram. After a change it begins again.
  const now = ran && ran.of === logic && ran.dt === dt ? ran : undefined;
  const values = now?.values;
  useEffect(() => { if (!values) onValues?.(undefined); }, [values, onValues]);
  const at = (steps: number) => `${Number((steps * dt!).toPrecision(12))} s`;
  const textOf = (id: string, type: DataType) => texts[id] ?? begins(type);

  const [kinds, types] = [shows.some((x) => x.what), shows.some((x) => x.type)];

  const step = (e: FormEvent) => {
    e.preventDefault();
    const given: Record<string, Value> = {};
    for (const port of logic.inputs) {
      const value = port.type && typedValue(port.type, textOf(port.id, port.type));
      if (value === undefined) { setWhy(`The value for ${port.name} is not one. ${port.type?.length === undefined ? 'Give one value.' : `Give ${port.type.length} values with commas between them.`}`); return; }
      given[port.id] = value;
    }
    try {
      // Without a rate there is no element with a time, or else there would be an error. So the 1 is never used.
      const done = stepElements(logic, now?.memory ?? startLogic(logic, dt ?? 1), given, dt ?? 1);
      const next = shows.map(({ source, shape }) => { const list = done.of(source); return valueText(shape, shape?.length === undefined ? list[0] : list); });
      setRan({ of: logic, dt, memory: done.memory, step: (now?.step ?? 0) + 1, values: next });
      onValues?.(new Map(shows.map(({ source }, i) => ['port' in source ? source.port : source.element, next[i]])));
      setWhy(undefined);
    } catch (error) { setWhy((error as Error).message); }
  };

  return (
    <div className="bk-edit">
      <p className="secondary">{REFERENCE}</p>
      <form className="lg-fields" onSubmit={step}>
        {logic.inputs.map((port) => port.type && <Input key={port.id} name={port.name} type={port.type} text={textOf(port.id, port.type)} onText={(text) => setTexts((t) => ({ ...t, [port.id]: text }))} />)}
        {children}
        <button type="submit" className="btn primary">Step</button>
        <button type="button" className="btn" disabled={!now} onClick={() => setRan(undefined)}>Start again</button>
      </form>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
      <p className="secondary" role="status">{now ? `Step ${now.step} is done.${dt === undefined ? '' : ` It ran at ${at(now.step - 1)}, and the next one runs at ${at(now.step)}.`}` : 'No step yet.'}</p>
      {shows.length > 0 && (
        <div className="scroll-x">
          <table className="t" aria-label="Values">
            <thead><tr><th scope="col">Name</th>{kinds && <th scope="col">What it is</th>}<th scope="col">Value</th>{types && <th scope="col">Type and unit</th>}</tr></thead>
            <tbody>{shows.map((x, i) => <tr key={i}><th scope="row">{x.label}</th>{kinds && <td>{x.what}</td>}<td>{values?.[i] ?? '–'}</td>{types && <td>{x.type}</td>}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
