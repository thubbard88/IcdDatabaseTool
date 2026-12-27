import { useState } from 'react';
import { lookalikes, signalNotes, signalOf, valueCount, type EnumRow, type Problem, type SignalForm } from '../../lib/addSignal';
import type { Draft } from '../../lib/addSignalFrames';
import { rangeText } from '../../../core/fieldDetails';
import { isNumeric, nextRow } from '../../../core/newSignal';
import { DELAY_HELP, MAX_RATE_HELP } from '../../lib/hints';
import { signalById } from '../../../core/routing';
import { perSecond } from '../../../core/sampling';
import type { Project, Signal } from '../../../core/model/types';
import { ChipGroup, KeyValue, Panel } from '../ui';
import { controlId, problemOf, Text } from '../guided/fields';

export interface StepProps {
  base: Project;
  draft: Draft;
  edit: (change: (d: Draft) => Draft) => void;
  /** Problems to show: none until someone tried to go on. */
  problems: Problem[];
}

const TYPES: { value: Signal['type']; label: string }[] = [{ value: 'float', label: 'Float' }, { value: 'uint', label: 'Unsigned integer' }, { value: 'enum', label: 'Enumeration' }, { value: 'bool', label: 'Boolean' }];
export const typeLabel = (t: Signal['type'] | undefined) => TYPES.find((x) => x.value === t)?.label ?? t;

/** What a definition says, for reading. */
export function Definition({ signal: s }: { signal: Signal }) {
  return (
    <KeyValue rows={[
      ['ID', <span className="mono">{s.id}</span>], ['Type', typeLabel(s.type)], ['Range', rangeText(s)],
      ...(s.type === 'float' || s.type === 'uint' ? [['Resolution', s.resolution && `${s.resolution}${s.unit ? ' ' + s.unit : ''}`] as [string, string | undefined]] : []),
      ['Update', s.onChange ? 'On change, no periodic rate' : s.rateHz === undefined ? undefined : `${s.rateHz} Hz or faster`],
      ['Specified delay', s.latencyMs === undefined ? undefined : `${s.latencyMs} ms`],
      ['End-to-end limit', s.endToEndMs === undefined ? undefined : `${s.endToEndMs} ms`],
    ]} />
  );
}

export function SignalStep({ base, draft, edit, problems }: StepProps) {
  const f = draft.signal;
  const set = (part: Partial<SignalForm>) => edit((d) => ({ ...d, signal: { ...d.signal, ...part } }));
  const s = signalOf(base, draft);
  const count = valueCount(s);
  const alike = f.mode === 'new' ? lookalikes(base, f.name).slice(0, 4) : [];
  const text = (field: keyof SignalForm & string, label: string, more: { hint?: string; numeric?: boolean; rows?: number; wide?: boolean } = {}) =>
    <Text field={field} label={label} value={f[field] as string} onChange={(v) => set({ [field]: v })} problems={problems} {...more} />;
  const numeric = isNumeric(f.type);
  const unit = f.unit.trim() ? `, ${f.unit.trim()}` : '';

  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="Signal">
          <ChipGroup label="Where the definition comes from" options={[{ value: 'new', label: 'Define a new signal' }, { value: 'reuse', label: 'Reuse one from the catalogue' }]} value={f.mode} onChange={(mode) => set({ mode })} />
          {f.mode === 'reuse' ? <Reuse {...{ base, draft, problems }} onPick={(reuse) => set({ reuse })} /> : (
            <div className="as-form as-gap">
              {text('name', 'Name', { hint: 'Stored in square brackets, which are added for you' })}
              {text('owner', 'Owner, optional')}
              {text('description', 'Engineering description', { rows: 2, wide: true })}
            </div>
          )}
          {alike.length > 0 && (
            <div className="callout warn as-gap" role="status">
              <strong>{alike[0].same ? 'This name is taken' : 'Already in the catalogue'}</strong>
              <ul className="as-list">
                {alike.map(({ signal: x }) => (
                  <li key={x.id}>
                    {x.name}, <span className="mono">{x.id}</span>{rangeText(x) ? `, ${rangeText(x)}` : ''}.{' '}
                    {x.retiredBy ? <span className="muted">Retired, replaced by {x.retiredBy}.</span> : <button type="button" className="sig-link" onClick={() => set({ mode: 'reuse', reuse: x.id })}>Reuse {x.name}</button>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
        {f.mode === 'new' && (
          <>
            <Panel title="Values">
              <ChipGroup label="Logical type" options={TYPES} value={f.type} onChange={(type) => set({ type, ...(type === 'enum' && !f.enumValues.length ? { enumValues: [nextRow([])] } : {}) })} />
              {problemOf(problems, 'type').map((x) => <p key={x} id={controlId('type')} tabIndex={-1} className="as-error">{x}</p>)}
              {numeric && (
                <div className="as-form as-gap">
                  {text('unit', 'Unit, optional')}
                  {text('min', `Lowest value${unit}`, { numeric: true })}
                  {text('max', `Highest value${unit}`, { numeric: true })}
                  {text('resolution', `Resolution${unit}`, { numeric: true, hint: 'Smallest step that matters' })}
                  {text('accuracy', `Accuracy, plus or minus${unit}, optional`, { numeric: true, hint: 'Largest error allowed at a receiver' })}
                  {text('bandwidthHz', 'Bandwidth, Hz, optional', { numeric: true, hint: 'Blank means not stated, which is not the same as 0' })}
                  {text('maxRate', `Fastest change, ${perSecond(f.unit)}, optional`, { numeric: true, hint: MAX_RATE_HELP })}
                  {text('positiveDirection', 'Positive direction, optional')}
                </div>
              )}
              {f.type === 'bool' && <div className="as-form as-gap">{text('falseMeaning', 'False means')}{text('trueMeaning', 'True means')}</div>}
              {f.type === 'enum' && <Values rows={f.enumValues} onRows={(enumValues) => set({ enumValues })} problems={problems} />}
            </Panel>
            <Panel title="Timing and validity">
              <ChipGroup label="Update mode" options={[{ value: 'periodic', label: 'Periodic' }, { value: 'change', label: 'On change' }]} value={f.update} onChange={(update) => set({ update })} />
              <div className="as-form as-gap">
                {f.update === 'periodic' ? text('rateHz', 'Required rate, Hz', { numeric: true }) : <p className="muted" style={{ fontSize: 13 }}>Sent when it changes. No periodic rate is stored.</p>}
                {text('latencyMs', 'Specified delay, ms, optional', { numeric: true, hint: DELAY_HELP })}
                {text('endToEndMs', 'End-to-end limit, ms, optional', { numeric: true, hint: 'From a new value at the sender to its use at a receiver, the bus and the receiver included' })}
                {text('staleMs', 'Stale after, ms, optional', { numeric: true })}
                {text('valueOnLoss', 'Value on loss, optional', { hint: 'For example: mark invalid' })}
                {text('validWhen', 'Valid when, optional')}
                {text('requirements', 'Requirements, optional', { rows: 2, hint: 'One to a line: the ID, then its title', wide: true })}
              </div>
            </Panel>
          </>
        )}
      </div>
      <aside className="as-side" aria-label="About this signal">
        <Panel title={f.mode === 'reuse' ? 'Chosen definition' : 'As it will be stored'}>
          {f.mode === 'reuse' && !s ? <p className="muted">Nothing chosen yet.</p> : s && <Definition signal={s} />}
          {f.mode === 'reuse' && s && <p className="as-hint as-gap">The definition is used as it stands and is not changed.</p>}
        </Panel>
        <Panel title="Values to tell apart">
          {count ? <><p style={{ fontSize: 22, fontWeight: 600 }}>{count.count.toLocaleString('en-US')}</p><p className="as-hint">{count.text} The raw encoding is chosen in step 4.</p></> : <p className="muted" style={{ fontSize: 13 }}>{numeric ? 'Enter the range and resolution.' : 'Enter the values.'}</p>}
          {signalNotes(base, draft).map((n) => <p key={n} className="as-hint as-gap">{n}</p>)}
        </Panel>
      </aside>
    </div>
  );
}

function Reuse({ base, draft, problems, onPick }: { base: Project; draft: Draft; problems: Problem[]; onPick: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const chosen = signalById(base, draft.signal.reuse);
  const found = base.signals.filter((s) => words.every((w) => `${s.name} ${s.id} ${s.unit ?? ''} ${s.description ?? ''}`.toLowerCase().includes(w)));
  const errors = problemOf(problems, 'reuse');
  return (
    <div className="as-gap stack">
      <label className="field"><span>Search the catalogue</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <fieldset className="as-choices" id={controlId('reuse')} tabIndex={-1} aria-describedby={errors.length ? controlId('reuse') + '-error' : undefined}>
        <legend className="sr-only">Signal to reuse</legend>
        {found.map((s) => (
          <label key={s.id} className="as-check">
            <input type="radio" name="as-reuse" checked={chosen === s} disabled={!!s.retiredBy} onChange={() => onPick(s.id)} />
            <span>{s.name} <span className="mono muted">{s.id}</span>{s.retiredBy && <span className="warn"> Retired, replaced by {s.retiredBy}</span>}</span>
          </label>
        ))}
        {!found.length && <p className="muted">No signals match.</p>}
      </fieldset>
      {errors.length > 0 && <span id={controlId('reuse') + '-error'} className="as-error">{errors.join(' ')}</span>}
    </div>
  );
}

function Values({ rows, onRows, problems }: { rows: EnumRow[]; onRows: (r: EnumRow[]) => void; problems: Problem[] }) {
  const set = (i: number, part: Partial<EnumRow>) => onRows(rows.map((r, j) => (j === i ? { ...r, ...part } : r)));
  const errors = problemOf(problems, 'enumValues');
  const cell = (field: string) => { const bad = problemOf(problems, field).length > 0; return { id: controlId(field), 'aria-invalid': bad || undefined, 'aria-describedby': bad ? controlId(field) + '-error' : undefined }; };
  const fault = (field: string) => problemOf(problems, field).map((x) => <span key={x} id={controlId(field) + '-error'} className="as-error">{x}</span>);
  return (
    <div className="as-gap">
      <div className="scroll-x">
        <table className="t" aria-label="Named values" style={{ minWidth: 560 }}>
          <thead><tr><th scope="col">Code</th><th scope="col">Name</th><th scope="col">Meaning</th><th scope="col">Reserved</th><th scope="col">Remove</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><input {...cell(`enumValues.${i}.value`)} aria-label={`Code of value ${i + 1}`} inputMode="numeric" style={{ width: 70 }} value={r.value} onChange={(e) => set(i, { value: e.target.value })} />{fault(`enumValues.${i}.value`)}</td>
                <td><input {...cell(`enumValues.${i}.name`)} aria-label={`Name of value ${i + 1}`} style={{ width: '100%' }} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />{fault(`enumValues.${i}.name`)}</td>
                <td><input aria-label={`Meaning of value ${i + 1}`} style={{ width: '100%' }} value={r.meaning} onChange={(e) => set(i, { meaning: e.target.value })} /></td>
                <td><input type="checkbox" aria-label={`Value ${i + 1} is reserved`} checked={r.reserved} onChange={(e) => set(i, { reserved: e.target.checked })} /></td>
                <td><button type="button" className="btn" aria-label={`Remove value ${i + 1}`} onClick={() => onRows(rows.filter((_, j) => j !== i))}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {errors.length > 0 && <p className="as-error">{errors.join(' ')}</p>}
      <button type="button" id={controlId('enumValues')} className="btn" style={{ marginTop: 8 }} onClick={() => onRows([...rows, nextRow(rows)])}>Add value</button>
    </div>
  );
}
