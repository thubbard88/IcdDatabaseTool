import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { variablesAmong } from '../../../core/bindings/counts';
import { allTargets } from '../../../core/bindings/data';
import { addEndpoints, COMMON_ENDPOINTS, copyPlan, HOW, keyFor, problemsOf, startSources, type How, type NewEndpoint } from '../../../core/bindings/endpoints';
import { leaving } from '../../lib/openEdits';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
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
  useUnapplied('add-endpoint', 'New software endpoint', rows.length > 0 || own.trim() !== '');
  // Where the form was opened from gets the focus back.
  const opener = useRef(document.activeElement as HTMLElement | null);
  const box = useRef<HTMLElement>(null);
  const ownBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const from = opener.current;
    box.current?.focus();
    return () => { if (from?.isConnected) from.focus(); };
  }, []);

  const taken = allTargets(p);
  const list: NewEndpoint[] = [];
  for (const row of rows) list.push({ name: row.name, how: row.how, from: row.from || undefined, key: row.key ?? keyFor(row.name, [...taken.map((t) => t.key!), ...list.map((x) => x.key)]) });
  const problems = problemsOf(p, list);
  const refused = (i: number, of: 'name' | 'key') => problems[i]?.of === of && <span className="bd-refused error" role="alert">{problems[i].why}</span>;
  const sources = useMemo(() => startSources(p), [p]);
  const there = (name: string) => taken.find((t) => t.name!.toLowerCase() === name.toLowerCase());
  const put = (name: string, how: How, common?: string) => setRows((had) => [...had, { at: next.current++, name, how, from: '', common }]);
  const set = (at: number, patch: Partial<Row>) => setRows((had) => had.map((x) => (x.at === at ? { ...x, ...patch } : x)));
  const waits = own.trim();
  const ready = rows.length > 0 && !waits && problems.every((x) => !x);
  /** The focus goes to the row that takes its place, and to the box for a name after the last. */
  const remove = (at: number, i: number) => {
    flushSync(() => setRows(rows.filter((x) => x.at !== at)));
    const buttons = box.current?.querySelectorAll<HTMLElement>('[data-remove]');
    (buttons?.[Math.min(i, buttons.length - 1)] ?? ownBox.current)?.focus();
  };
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
    <section ref={box} tabIndex={-1} className="ep-form stack" aria-labelledby={title}>
      <div className="panel-head">
        <h3 id={title}>Add software endpoints</h3>
        <button type="button" className="btn" onClick={() => leaving(onClose, 'add-endpoint')}>Close</button>
      </div>
      <p>A software endpoint is a program with its own names for signals: flight software, a SIL, a HIL rig, an iron bird, a recorder. Its variables are kept beside the ICD, and any number can be added.</p>
      <Editing>
        <div className="row" role="group" aria-label="Common ones">
          <span className="muted">Common ones, one click each</span>
          <button type="button" className="btn" disabled title="Flight software is always there.">✓ Flight software <span className="muted">is there</span></button>
          {COMMON_ENDPOINTS.map((c) => {
            const on = rows.some((x) => x.common === c.name);
            const had = there(c.name);
            return !on && had
              ? <button key={c.name} type="button" className="btn" disabled title={had.retired ? `${had.name} is retired. Restore it on the page Endpoints.` : `${had.name} is there.`}>✓ {c.name} <span className="muted">{had.retired ? 'is retired' : 'is there'}</span></button>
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
            <input ref={ownBox} value={own} placeholder="For example: Flight software, build B" onChange={(e) => setOwn(e.target.value)} />
          </label>
          <button type="submit" className="btn">Put on the list</button>
        </form>
        {rows.length > 0 && (
          <div className="ep-wide scroll-x">
            <table role="table" className="t" aria-label="Endpoints to add">
              <thead role="rowgroup"><tr role="row">{['Name', 'Key, made from the name', 'How it runs', 'Start from'].map((h) => <th key={h} role="columnheader" scope="col">{h}</th>)}<th role="columnheader" scope="col"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody role="rowgroup">
                {rows.map((row, i) => (
                  <tr role="row" key={row.at}>
                    <td role="cell" data-label="Name">
                      <input aria-label={`Name of new endpoint ${i + 1}`} value={row.name} aria-invalid={problems[i]?.of === 'name' || undefined} onChange={(e) => set(row.at, { name: e.target.value })} />
                      {refused(i, 'name')}
                    </td>
                    <td role="cell" data-label="Key, made from the name"><input className="mono" aria-label={`Key of new endpoint ${i + 1}`} value={list[i].key} aria-invalid={problems[i]?.of === 'key' || undefined} onChange={(e) => set(row.at, { key: e.target.value })} />{refused(i, 'key')}</td>
                    <td role="cell" data-label="How it runs">
                      <select aria-label={`How new endpoint ${i + 1} runs`} value={row.how} onChange={(e) => set(row.at, { how: e.target.value as How })}>
                        {Object.entries(HOW).map(([v, words]) => <option key={v} value={v}>{words}</option>)}
                      </select>
                    </td>
                    <td role="cell" data-label="Start from">
                      <select aria-label={`Start new endpoint ${i + 1} from`} value={row.from} onChange={(e) => set(row.at, { from: e.target.value })}>
                        <option value="">Empty</option>
                        {sources.map((s) => <option key={s.id} value={s.id}>The names of {s.name} ({plural(s.count, 'variable')})</option>)}
                      </select>
                      {row.from && <CopyNote project={p} from={row.from} how={row.how} />}
                    </td>
                    <td role="cell"><button type="button" className="btn" data-remove aria-label={`Remove new endpoint ${i + 1}`} onClick={() => remove(row.at, i)}>Remove</button></td>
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
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        {rows.length > 0 && waits && <span className="warn" role="status">{waits} is not on the list yet. Put it on the list, or clear the box.</span>}
        {rows.length > 1 && !waits && <span className="muted">One step of Undo takes them all back.</span>}
      </div>
    </section>
  );
}

/** What is copied and what is left out, said before anything is added. */
function CopyNote({ project, from, how }: { project: Project; from: string; how: How }) {
  const { names, noPath, several, twice } = useMemo(() => copyPlan(project, from, how), [project, from, how]);
  const copied = variablesAmong(names);
  const left = [
    noPath && `${noPath} without a path or set aside`,
    several && `${several} on a path that has two names`,
    twice && `${twice} with a name that is used ${how === 'recorder' ? 'more than once' : 'in more than one LRU'}`,
  ].filter(Boolean);
  return (
    <p className={'ep-note ' + (left.length ? 'warn' : 'muted')}>
      {plural(copied, 'variable')} {copied === 1 ? 'is' : 'are'} copied.{left.length > 0 && ` Left out: ${left.join(', ')}.`}
    </p>
  );
}
