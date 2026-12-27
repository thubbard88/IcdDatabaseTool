import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Project, Signal } from '../../../core/model/types';
import type { Into, SignalKey } from '../../../core/editSignals';
import { list, plural, signalById } from '../../../core/routing';
import { DELAY_HELP } from '../../lib/hints';
import { stateOf, type Plan } from '../../lib/bulk/plan';
import { FIELDS, pastedSignals, PASTE_COLUMNS, planSignals, readSignals, type PasteColumn, type SignalEntry } from '../../lib/bulk/signals';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { ChipGroup } from '../ui';
import { useChanged, useUnapplied } from '../Unapplied';
import { Attention } from './Attention';
import { BulkPreview } from './BulkPreview';
import './bulk.css';

/** Names that a line lists before it only counts. */
const NAMED = 10;
const NONE: ReadonlySet<string> = new Set();
const named = (xs: string[]) => (xs.length > NAMED ? `${xs.slice(0, NAMED).join(', ')} and ${xs.length - NAMED} more` : list(xs));

/** Changes values of several signals: one value for all of them, or a table from a spreadsheet. The preview is the same for both, and so is what is refused. */
export function EditSeveral({ name, title, about, signals, fields, ticks, hidden = NONE, within, onClose, onDone }: {
  /** What the form is called, also where it is said that it holds something that is not applied. */
  name: string;
  title: ReactNode;
  about: ReactNode;
  /** Those that one value is for. */
  signals: Signal[];
  fields: SignalKey[];
  /** Lists the signals, each with a tick. */
  ticks?: boolean;
  /** Signals that a filter hides. */
  hidden?: ReadonlySet<string>;
  /** The signals that a pasted table may be about, with what to say of another one. */
  within?: { ids: ReadonlySet<string>; where: string };
  onClose: () => void;
  onDone: (text: string, after: Project) => void;
}) {
  // The preview names the shared revisions, so the question about them does not come once more.
  const { project: p, take } = useProject();
  const [way, setWay] = useState<'value' | 'paste'>(signals.length ? 'value' : 'paste');
  const [key, setKey] = useState<SignalKey>(fields[0]);
  const [value, setValue] = useState('');
  const [text, setText] = useState('');
  const [mapped, setMapped] = useState<Record<number, PasteColumn>>({});
  const [off, setOff] = useState<string[]>([]);
  /** Rows that were left out because they are not valid. */
  const [out, setOut] = useState<string[]>([]);
  const [into, setInto] = useState<Into>();
  const [withHidden, setWithHidden] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  useUnapplied('many', name, useChanged([way, key, value, text, mapped, off]), onClose);
  const set = (act: () => void) => { act(); setReviewing(false); setOut([]); setInto(undefined); };
  const { label, unit } = FIELDS.find((x) => x.key === key)!;
  const table = useMemo(() => (way === 'paste' ? readSignals(p, text, mapped) : undefined), [way, p, text, mapped]);
  const ready = way === 'paste' ? !!table!.rows.length : value.trim() !== '' && signals.length > 0;

  const make = useMemo(() => (): { plan: Plan; hiding: number } => {
    const all: SignalEntry[] = table
      ? pastedSignals(p, table, within)
      : signals.filter((s) => !off.includes(s.id)).map((s) => ({ key: s.id, id: s.id, name: s.name, cells: { [key]: value } }));
    const skip = new Set(out);
    const entries = all.filter((e) => !skip.has(e.key));
    const behind = (e: SignalEntry) => e.id !== undefined && hidden.has(e.id);
    return { plan: planSignals(p, withHidden ? entries : entries.filter((e) => !behind(e)), { heads: table?.heads, hidden, notes: out.length ? [`${plural(out.length, 'row')} left out.`] : [], into }), hiding: entries.filter(behind).length };
  }, [p, table, within, signals, off, key, value, out, hidden, withHidden, into]);
  // The list with ticks says at once what happens. Elsewhere it can be thousands, so it is worked out for the preview.
  const made = useMemo(() => (ready && (ticks || reviewing) ? make() : undefined), [ready, ticks, reviewing, make]);
  const plan = made?.plan;
  const rows = useMemo(() => new Map(plan?.rows.map((r) => [r.key, r])), [plan]);
  const open = plan?.rows.filter((r) => !r.readOnly) ?? [];
  const bad = way === 'value' && ticks && open.length && open.every((r) => stateOf(r) === 'invalid') ? open[0].cells.find((c) => c.problem)!.problem : undefined;
  const nothing = !!plan && ticks && way === 'value' && !plan.released && !plan.rows.some((r) => ['change', 'invalid'].includes(stateOf(r)));
  const doing = useMemo(() => plan?.rows.filter((r) => stateOf(r) === 'change') ?? [], [plan]);
  // The signals that change, for what needs a look afterwards. A row that was pasted has the name.
  const ids = useMemo(() => { if (!plan || plan.project === p) return []; return p.signals.filter((s) => { const now = signalById(plan.project, s.id); return !s.retiredBy && !!now?.retiredBy; }).map((s) => s.id); }, [plan, p]);

  const review = (e: FormEvent) => {
    e.preventDefault();
    if (ready && !bad && !nothing) setReviewing(true);
  };
  const apply = () => {
    if (!plan) return;
    // Only what was shown is written. Where the project is another one by now, the preview shows that one next.
    let shown = false;
    if (!take((q) => { shown = q === p; return shown ? plan.project : q; }) || !shown) return;
    const after = plan.project;
    const old = new Set(p.signals.map((s) => s.id));
    const fresh = after.signals.flatMap((s) => (old.has(s.id) ? [] : [s.id]));
    const what = way === 'value' ? `${label}${ticks ? ' needed' : ''} is now ${doing[0].cells[0].after}${unit ? ` ${unit}` : ''} for ${named(doing.map((r) => r.name))}.` : `Changed ${plural(doing.length, 'signal')} from the pasted table.`;
    const where = into && plan.released ? ` For released messages it is in ${named(into === 'new' ? plan.released.fresh : plan.released.work!)}.` : '';
    onDone(`${what}${where}${fresh.length ? ` New signals: ${named(fresh)}.` : ''} ${ticks ? 'What each bus sends is unchanged.' : 'Undo takes it back.'}`, after);
  };
  const problemId = 'many-problem';
  /** The preview was left with Back, so the focus goes to where it was opened. */
  const cameBack = useRef(false);
  return (
    <form className="values many bulk" aria-label={name} noValidate onSubmit={review} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); onClose(); } }}>
      <h3>{title}</h3>
      <p className="secondary">{about}</p>
      <ChipGroup label="Take the values from" options={[{ value: 'value', label: 'One value for all' }, { value: 'paste', label: 'A pasted table' }]} value={way} onChange={(w) => set(() => setWay(w))} />
      <Editing>
        {way === 'value' ? (signals.length === 0 ? <p>Select the signals first: Shift with a click or an arrow key takes several rows, Ctrl or Cmd one more.</p> : <div className="values-fields">
          <label className="field">
            <span>What to change</span>
            <select value={key} onChange={(e) => set(() => setKey(e.target.value as SignalKey))}>{FIELDS.filter((x) => fields.includes(x.key)).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
          </label>
          <div className="field">
            <label className="field">
              <span>New value{unit ? ` (${unit})` : ''}</span>
              <input type="text" autoFocus autoComplete="off" value={value} aria-invalid={!!bad} aria-describedby={problemId} onChange={(e) => set(() => setValue(e.target.value))} />
            </label>
            {bad ? <span id={problemId} className="error">{bad}</span> : <span id={problemId} className="field-help muted">{key === 'latencyMs' ? DELAY_HELP : ''}</span>}
          </div>
        </div>) : <>
          <label className="field"><span>Paste rows from a spreadsheet</span>
            <textarea rows={text ? 2 : 4} autoFocus value={text} placeholder={['Signal ID', 'Minimum', 'Maximum', 'Required rate (Hz)'].join('\t')} onChange={(e) => {
              // A line that is mended keeps the columns as they were set.
              if (e.target.value.split('\n')[0] !== text.split('\n')[0]) setMapped({});
              set(() => setText(e.target.value));
            }} />
          </label>
          <p className="muted">One row for each signal, with a column for its ID or name. An empty cell leaves the value as it is.</p>
          {table!.rows.length > 0 && <div className="bulk-columns" role="group" aria-label="Pasted columns">{table!.columns.map((k, i) => (
            <label className="field" key={i}><span>{table!.heading?.[i]?.trim() || `Column ${i + 1}`}</span>
              <select value={k} aria-label={`Column ${i + 1}${table!.heading?.[i] ? `, ${table!.heading[i]}` : ''}`} onChange={(e) => {
                const k = e.target.value as PasteColumn;
                // One value is read from one column: another one that had this gives it up.
                set(() => setMapped({ ...Object.fromEntries(Object.entries(mapped).map(([j, x]) => [j, x === k ? 'skip' : x])), [i]: k }));
              }}>
                {PASTE_COLUMNS.map(([v, x]) => <option key={v} value={v}>{x}</option>)}
              </select>
              <span className="muted">{table!.rows[0][i]}</span>
            </label>
          ))}</div>}
        </>}
        {ticks && way === 'value' && <div className="scroll-x">
          <table className="t" aria-label="Signals to change" style={{ minWidth: 460 }}>
            <thead><tr><th scope="col">Signal</th><th scope="col">{label} now</th><th scope="col">What happens</th></tr></thead>
            <tbody>
              {signals.map((s) => {
                const row = rows.get(s.id);
                const state = row && stateOf(row);
                const now = s[key as 'rateHz'];
                return (
                  <tr key={s.id}>
                    <th scope="row"><label className="values-check"><input type="checkbox" checked={!off.includes(s.id)} onChange={(e) => set(() => setOff(e.target.checked ? off.filter((x) => x !== s.id) : [...off, s.id]))} />{s.name}</label></th>
                    <td>{key === 'rateHz' && s.onChange ? 'On change' : now === undefined ? 'Not set' : `${now} ${unit}`}</td>
                    <td>{off.includes(s.id) ? 'Left as it is' : !row ? '' : row.readOnly ?? (state === 'same' ? 'It has this value already.' : state === 'invalid' ? row.cells.find((c) => c.problem)!.problem : row.note)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>}
      </Editing>
      {reviewing && plan ? (
        <BulkPreview
          project={p} plan={plan} what="signal" hidden={made.hiding} withHidden={withHidden} onWithHidden={setWithHidden}
          into={into} onInto={setInto} onLeaveOut={(keys) => setOut([...out, ...keys])} onApply={apply} onBack={() => { cameBack.current = true; setReviewing(false); }} onCancel={onClose}
        >
          {plan.project !== p && <Attention before={p} after={plan.project} ids={ids} />}
        </BulkPreview>
      ) : (
        <div className="row">
          <Editing><button ref={(el) => { if (el && cameBack.current) { cameBack.current = false; el.focus(); } }} type="submit" className="btn primary" disabled={!ready || !!bad || nothing}>Review the change</button></Editing>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      )}
    </form>
  );
}
