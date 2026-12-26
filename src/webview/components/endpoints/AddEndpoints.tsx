import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { allTargets } from '../../lib/bindings/data';
import { addEndpoints, COMMON_ENDPOINTS, copyPlan, HOW, keyFor, problemsOf, startSources, type How, type NewEndpoint } from '../../lib/bindings/endpoints';
import { leaving } from '../../lib/openEdits';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { Editing } from '../readOnly/Editing';
import { useUnapplied } from '../Unapplied';
import '../bindings/bindings.css';
import './endpoints.css';

/** A row of the list of what will be added. Without a key of its own, the key follows the name. */
interface Row { at: number; name: string; key?: string; how: How; from: string; common?: string }

const MEANS: Record<How, [string, string]> = {
  lru: ['ADC-1 and FCC-1 each run software of their own, as on the aircraft.', 'can be used again in another LRU: out.valid in ADC-1 and in FCC-1 are two variables.'],
  target: ['One model or bench program holds every LRU, for example one SIL executable.', 'belongs to one LRU only: adc1.valid and fcc1.valid. The same name in a second LRU is reported.'],
  recorder: ['It reads signals and never runs an LRU, for example a flight test recorder.', 'is the name of a recorded channel, and is used once.'],
};
const FORM = 'add-endpoint';

/**
 * Adds software endpoints, one or several in one step of Undo. It opens in place, on the page Endpoints, on the page of an
 * LRU and on Signal bindings. `onAdded` gets their IDs, so that the page can show their columns.
 */
export function AddEndpoints({ onClose, onAdded }: { onClose: () => void; onAdded?: (ids: string[]) => void }) {
  const { project: p, update } = useProject();
  const [rows, setRows] = useState<Row[]>([]);
  const [own, setOwn] = useState('');
  const next = useRef(1);
  const title = useId();
  useUnapplied(FORM, 'New software endpoint', rows.length > 0 || own.trim() !== '');
  // Where the form was opened from gets the focus back.
  const opener = useRef(document.activeElement as HTMLElement | null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const from = opener.current;
    box.current?.focus();
    return () => { if (from?.isConnected) from.focus(); };
  }, []);

  const taken = allTargets(p);
  const list: NewEndpoint[] = [];
  for (const row of rows) list.push({ name: row.name, how: row.how, from: row.from || undefined, key: row.key ?? keyFor(row.name, [...taken.map((t) => t.key!), ...list.map((x) => x.key)]) });
  const problems = problemsOf(p, list);
  const sources = useMemo(() => startSources(p), [p]);
  const there = (name: string) => taken.some((t) => t.name!.toLowerCase() === name.toLowerCase());
  const put = (name: string, how: How, common?: string) => setRows((had) => [...had, { at: next.current++, name, how, from: '', common }]);
  const set = (at: number, patch: Partial<Row>) => setRows((had) => had.map((x) => (x.at === at ? { ...x, ...patch } : x)));
  const ready = rows.length > 0 && problems.every((x) => !x);
  const add = () => {
    const made = addEndpoints(p, list);
    if (made.refused !== undefined) return;
    update((x) => (x === p ? made.project : addEndpoints(x, list).project ?? x));
    setRows([]);
    setOwn('');
    onAdded?.(made.ids);
    onClose();
  };

  if (p.integrationNewer !== undefined) return null;
  return (
    <section ref={box} tabIndex={-1} className="ep-add stack" aria-labelledby={title}>
      <div className="panel-head">
        <h3 id={title}>Add software endpoints</h3>
        <button type="button" className="btn" onClick={() => leaving(onClose, FORM)}>Close</button>
      </div>
      <p>A software endpoint is a program with its own names for signals: flight software, a SIL, a HIL rig, an iron bird, a recorder. Its variables are kept beside the ICD, and any number can be added.</p>
      <Editing>
        <div className="row" role="group" aria-label="Common ones">
          <span className="muted">Common ones, one click each</span>
          <button type="button" className="btn" disabled title="Flight software is always there.">✓ Flight software <span className="muted">is there</span></button>
          {COMMON_ENDPOINTS.map((c) => {
            const on = rows.some((x) => x.common === c.name);
            return !on && there(c.name)
              ? <button key={c.name} type="button" className="btn" disabled title={`${c.name} is there.`}>✓ {c.name} <span className="muted">is there</span></button>
              : (
                <button key={c.name} type="button" className="btn" aria-pressed={on} onClick={() => (on ? setRows(rows.filter((x) => x.common !== c.name)) : put(c.name, c.how, c.name))}>
                  {on ? '✓' : '+'} {c.name}
                </button>
              );
          })}
        </div>
        <form className="row ep-own" onSubmit={(e) => { e.preventDefault(); if (own.trim()) { put(own.trim(), 'lru'); setOwn(''); } }}>
          <label className="field">
            <span>Or a name of your own</span>
            <input value={own} placeholder="For example: Flight software, build B" onChange={(e) => setOwn(e.target.value)} />
          </label>
          <button type="submit" className="btn">Put on the list</button>
        </form>
        {rows.length > 0 && (
          <div className="scroll-x">
            <table className="t" aria-label="Endpoints to add">
              <thead><tr><th scope="col">Name</th><th scope="col">Key, made from the name</th><th scope="col">How it runs</th><th scope="col">Start from</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={row.at}>
                    <td>
                      <input aria-label={`Name of new endpoint ${i + 1}`} value={row.name} aria-invalid={problems[i] ? true : undefined} onChange={(e) => set(row.at, { name: e.target.value })} />
                      {problems[i] && <span className="bd-refused error" role="alert">{problems[i]}</span>}
                    </td>
                    <td><input className="mono" aria-label={`Key of new endpoint ${i + 1}`} value={list[i].key} onChange={(e) => set(row.at, { key: e.target.value })} /></td>
                    <td>
                      <select aria-label={`How new endpoint ${i + 1} runs`} value={row.how} onChange={(e) => set(row.at, { how: e.target.value as How })}>
                        {Object.entries(HOW).map(([v, words]) => <option key={v} value={v}>{words}</option>)}
                      </select>
                    </td>
                    <td>
                      <select aria-label={`Start new endpoint ${i + 1} from`} value={row.from} onChange={(e) => set(row.at, { from: e.target.value })}>
                        <option value="">Empty</option>
                        {sources.map((s) => <option key={s.id} value={s.id}>The names of {s.name} ({s.count})</option>)}
                      </select>
                      {row.from && <CopyNote project={p} from={row.from} how={row.how} />}
                    </td>
                    <td><button type="button" className="btn" aria-label={`Remove new endpoint ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.at !== row.at))}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Editing>
      <div className="scroll-x">
        <table className="t" aria-label="The three ways">
          <thead><tr><th scope="col">How it runs</th><th scope="col">What it means</th><th scope="col">So a variable name</th></tr></thead>
          <tbody>{(Object.keys(HOW) as How[]).map((h) => <tr key={h}><th scope="row">{HOW[h]}</th><td>{MEANS[h][0]}</td><td>{MEANS[h][1]}</td></tr>)}</tbody>
        </table>
      </div>
      <p>Used both ways? Add two endpoints, as SIL and SIL, whole aircraft. A configuration then says for each LRU which of them it runs as.</p>
      <p className="muted">Start from makes a copy for each path that has a name there. The endpoint it is copied from is not changed, and neither is the ICD. The key is used in CSV files and in quick entry, and can be changed later.</p>
      <div className="row">
        <Editing><button type="button" className="btn primary" disabled={!ready} onClick={add}>{rows.length > 1 ? `Add ${rows.length} endpoints and show them` : rows.length ? 'Add 1 endpoint and show it' : 'Add endpoints'}</button></Editing>
        <button type="button" className="btn" onClick={() => leaving(onClose, FORM)}>Cancel</button>
        {rows.length > 1 && <span className="muted">One step of Undo takes them all back.</span>}
      </div>
    </section>
  );
}

/** What is copied and what is left out, said before anything is added. */
function CopyNote({ project, from, how }: { project: Project; from: string; how: How }) {
  const { names, noPath, several, twice } = useMemo(() => copyPlan(project, from, how), [project, from, how]);
  const left = [
    noPath && `${noPath} with no path`,
    several && `${plural(several, 'path')} with two names`,
    twice && `${twice} with a name that is used ${how === 'recorder' ? 'more than once' : 'in more than one LRU'}`,
  ].filter(Boolean);
  return (
    <p className={'ep-note ' + (left.length ? 'warn' : 'muted')}>
      {plural(names.length, 'variable')} {names.length === 1 ? 'is' : 'are'} copied.{left.length > 0 && ` Left out: ${left.join(', ')}.`}
    </p>
  );
}
