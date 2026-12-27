import { Fragment, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { setRolesAt, stepFor, type Step } from '../../lib/instances/roles';
import { neededOf } from '../../lib/instances/installed';
import { deviceName, deviceOf, interfaceRevision, messageLabel, messageOf } from '../../lib/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { frameText, forNeed, pathTarget, receiveRows, type ForNeed, type ReceiveRow } from '../../lib/receives';
import { differs } from '../../lib/expected/shown';
import { consequences } from '../../lib/roleEdit';
import { arrivalAt } from '../../lib/routeCause';
import { Go, useCameFrom, useRoute } from '../../lib/router';
import { list, plural } from '../../lib/routing';
import { useView } from '../../lib/useView';
import { useArrival } from '../useArrival';
import { Ctx } from '../../model/store';
import type { Project, Role } from '../../model/types';
import { MessageNames } from '../bindings/MessageNames';
import { useNamesAfterEdit } from '../bindings/BindingEffect';
import { NeedsTable, type Run } from '../instances/Installation';
import { Problems } from '../instances/Revisions';
import { SendButton } from '../between/SendButton';
import { RowLeft } from '../ReturnBar';
import { ConfirmRole } from '../routing/EditBar';
import { SourceBar } from '../routing/SourceBar';
import { ChipGroup, Panel } from '../ui';
import { StepOf } from '../workflow/StepOf';
import { BroughtSignals } from './BroughtSignals';
import { Why } from './Why';
import { WireTable } from './WireTable';
import './receives.css';
import { signalNames } from '../../lib/signalNames';
import { Editing } from '../readOnly/Editing';
import { useDone } from '../useDone';

interface Props { view: InstanceView; project: Project; /** InstalledDevice.id */ device: string }

/** Step 3 for one installed LRU: what it needs, and the messages it can and cannot subscribe to. */
export function Receives(props: Props) {
  // The page of an LRU is also drawn without a store, and then only the needs are shown.
  if (useContext(Ctx)) return <Stored {...props} />;
  return <Panel title="Needs"><NeedsTable {...props} run={(edit) => !props.view.run(edit).problems.length} names /></Panel>;
}

const FILTERS = ['all', 'available', 'subscribed', 'unavailable'] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_NAMES: Record<Filter, string> = { all: 'All', available: 'Available', subscribed: 'Subscribed', unavailable: 'Unavailable' };
const fits: Record<Filter, (r: ReceiveRow) => boolean> = {
  all: () => true, available: (r) => !r.subscribed && !r.reasons.length, subscribed: (r) => r.subscribed, unavailable: (r) => r.reasons.length > 0 && !r.unused,
};
/** Subscribed first, then what can be chosen, each in the order of the project. */
const order = (r: ReceiveRow) => (r.subscribed ? 0 : r.reasons.length && !r.unused ? 2 : 1);
/** As many rows as are drawn at a time. */
const MORE = 50;

type Asking = { row: ReceiveRow; role: Role; step?: Exclude<Step, { kind: 'set' }> };

function Stored({ view, project, device }: Props) {
  const { design } = view;
  const name = deviceName(design, device);
  const place = `devices/receives/${device}`;
  const [need, setNeed] = useView(`${place}/need`, '');
  const [filter, setFilter] = useView<Filter>(`${place}/filter`, 'all');
  const [search, setSearch] = useView(`${place}/search`, '');
  const [open, setOpen] = useView<string[]>(`${place}/open`, []);
  const [most, setMost] = useView(`${place}/most`, MORE);
  const [from, forget] = useCameFrom();
  const [asking, setAsking] = useState<Asking>();
  const [failed, setFailed] = useState<string[]>([]);
  const [said, setSaid] = useDone();
  /** How many it was subscribed to before what `said` tells of. */
  const [before, setBefore] = useState(0);
  const subscribed = view.design.subscriptions.filter((s) => s.device === device).length;
  const line = useRef<HTMLParagraphElement>(null);
  const route = useRoute();
  const arrival = useArrival<HTMLDivElement>(route.target, route.target?.show === 'receives');
  const table = useRef<HTMLDivElement>(null);
  const list_ = useRef<HTMLDivElement>(null);
  const [names, watchNames] = useNamesAfterEdit(project);
  const run: Run = (edit, text) => {
    watchNames();
    setBefore(subscribed);
    const { problems } = view.run(edit);
    setFailed(problems);
    setSaid(problems.length ? '' : text);
    // What the reader chose themselves is not a row to tell them about.
    if (!problems.length) forget();
    if (!problems.length) line.current?.focus();
    return !problems.length;
  };

  const x = deviceOf(design, device);
  const own = interfaceRevision(design, x?.interfaceRevision);
  const owner = own && design.interfaces.find((i) => i.revisions.some((r) => r.id === own.id));
  const needs = neededOf(design, device);
  const chosen = own?.inputs.find((i) => i.id === need);
  const required = needs.filter((n) => n.input?.required);
  /** The need that a subscribed message is read for. */
  const readFor = (messageId: string) => { const s = design.subscriptions.find((y) => y.device === device && y.messageId === messageId); return own?.inputs.find((i) => i.id === s?.input); };

  const all = useMemo(() => receiveRows(project, name), [project, name]);
  const scoped: ForNeed[] = useMemo(() => (chosen ? forNeed(project, design, name, chosen, all) : all.map((row) => ({ row }))), [project, design, name, chosen, all]);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? scoped.filter((r) => words.every((w) => r.row.words.includes(w))) : scoped;
  // What cannot be chosen is listed for one need or a search, so that a large aircraft does not fill the page. It is always counted.
  const listsAll = !!chosen || words.length > 0 || filter === 'unavailable';
  const matching = found.filter((r) => fits[filter](r.row));
  const listed = matching.filter((r) => listsAll || r.row.subscribed || !r.row.reasons.length).sort((a, b) => order(a.row) - order(b.row));
  const held = matching.filter((r) => !r.row.unused && !listed.includes(r)).length;
  // Amber only for what was asked for and does not come.
  const broken = all.filter((r) => r.subscribed && fits.unavailable(r)).length;
  const count = (f: Filter) => found.filter((r) => fits[f](r.row)).length;
  // The row that a repair was started from, or the message it is of, should its path be another one now.
  const back = from === undefined ? undefined : all.find((r) => r.key === from) ?? all.find((r) => from.startsWith(`${r.message.id} `));
  const left = back && !listed.some((r) => r.row.key === back.key) ? scoped.find((r) => r.row.key === back.key)?.row ?? back : undefined;
  const beyond = listed.findIndex((r) => r.row.key === back?.key);
  const shown = listed.slice(0, Math.max(most, beyond + 1));
  // The names of a subscribed message stand under the first of its rows, and once.
  const named = new Set<string>();

  const choose = (to: string) => { forget(); setNeed(to); setMost(MORE); };
  // The messages of a need are listed below the needs, further down than the screen may reach.
  const toNeed = (id: string) => {
    choose(id === need ? '' : id);
    if (id === need) return;
    // Drawn by then.
    setTimeout(() => { list_.current?.scrollIntoView?.({ block: 'start' }); list_.current?.focus({ preventScroll: true }); }, 0);
  };
  const narrow = (to: Filter) => { forget(); setFilter(to); setMost(MORE); };
  const showUnavailable = () => {
    choose(''); setSearch(''); setFilter('unavailable');
    // Drawn by then.
    setTimeout(() => { list_.current?.scrollIntoView?.({ block: 'start' }); list_.current?.focus({ preventScroll: true }); }, 0);
  };
  const show = (row: ReceiveRow) => {
    setFilter('all'); setSearch(row.reasons.length && !chosen ? row.name : ''); forget();
    setMost(all.length + MORE);
    // Drawn by then.
    setTimeout(() => table.current?.querySelector<HTMLElement>(`[data-place="${row.key}"] button`)?.focus(), 0);
  };
  const close = () => { const key = asking?.row.key; setAsking(undefined); table.current?.querySelector<HTMLInputElement>(`[data-place="${key}"] input`)?.focus(); };
  const apply = (row: ReceiveRow, role: Role, input?: string) => {
    setAsking(undefined);
    run((d) => setRolesAt(d, [{ messageId: row.message.id, device }], role, input), role ? `${name} subscribes to ${row.name}.` : `${name} no longer subscribes to ${row.name}.`);
  };
  const toggle = (row: ReceiveRow, on: boolean) => {
    setFailed([]);
    if (!on) return consequences(project, { messageId: row.message.id, device: name }, '').length ? setAsking({ row, role: '' }) : apply(row, '');
    if (chosen) return apply(row, 'S', chosen.id);
    const step = stepFor(design, { messageId: row.message.id, device }, 'S');
    if (step.kind === 'set') apply(row, 'S');
    else setAsking({ row, role: 'S', step });
  };

  return (
    <div ref={arrival} id="lru-receives" tabIndex={-1} className="stack rcv jumped" role="region" aria-label="Receives">
      <div>
        <StepOf step={3} />
        <h2>Receives</h2>
      </div>
      <SendButton view={view} device={device} way="receive" />
      <ul className="rcv-tiles" aria-label={`What ${name} receives`}>
        {own && <Tile value={`${required.filter((n) => n.sources.length).length} of ${required.length}`} text="required needs have a source" warn={required.some((n) => !n.sources.length)} />}
        <Tile value={new Set(all.filter((r) => r.subscribed).map((r) => r.message.id)).size} text={`messages subscribed, on ${plural(all.filter((r) => r.subscribed && !r.unused).length, 'path')}`} />
        {/* Of the LRU, whatever need or search narrows the list below. */}
        <Tile value={all.filter(fits.unavailable).length} text={`unavailable paths: a message cannot arrive that way${broken ? `. ${broken} of them ${broken === 1 ? 'is' : 'are'} subscribed` : ''}`} warn={broken > 0}>
          {all.some(fits.unavailable) && <button type="button" className="jump" onClick={showUnavailable}>Show unavailable paths</button>}
        </Tile>
      </ul>
      <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}{said && subscribed > before && <> <Go to="software" param={name}>Software variables of {name}</Go></>}</p>
      {names}
      <Problems title="Nothing was changed" problems={failed} />

      {own && owner && (
        <Panel
          title="Needs"
          actions={<Go className="btn" to="devices" target={{ interface: owner.id, revision: own.id, tab: 'needs' }} comeBack={{ label: `${name} › Receives` }} title="A need is part of the description, so every LRU of it has it. No source is needed to add one.">Add a need</Go>}
        >
          <NeedsTable view={view} project={project} device={device} run={run} chosen={need} onChoose={toNeed} />
        </Panel>
      )}

      <div ref={list_} tabIndex={-1} className="jumped"><Panel title={chosen ? `For the need ${chosen.name}` : `What ${name} can receive`}>
        <div className="stack">
          <div className="row">
            <label className="field"><span>Search messages</span><input type="search" value={search} placeholder="Message, sender, signal or bus" onChange={(e) => { forget(); setSearch(e.target.value); setMost(MORE); }} /></label>
            <ChipGroup label="Availability" value={filter} onChange={narrow} options={FILTERS.map((f) => ({ value: f, label: `${FILTER_NAMES[f]} · ${count(f)}` }))} />
            {chosen && <button type="button" className="btn" onClick={() => choose('')}>Show every need</button>}
          </div>
          {left && <RowLeft why={`${left.name}${left.bus ? ` on ${left.bus}` : ''} is now ${left.subscribed && !left.reasons.length ? 'Subscribed' : left.reasons.length ? 'Unavailable' : 'Available'}, and the list shows ${FILTER_NAMES[filter]}${words.length ? ` for "${search.trim()}"` : ''}.`} onShow={() => show(left)} />}
          <p className="muted">A subscription is to the message, so it covers every path that the message arrives by. The buttons above count paths.</p>
          {held > 0 && <p className="muted" role="status">{plural(held, 'unavailable path')} {held === 1 ? 'is' : 'are'} not listed. Choose a need or search to list {held === 1 ? 'it' : 'them'}.</p>}
          {shown.length === 0 ? <p className="muted">{chosen && !scoped.length ? `No LRU sends what ${chosen.name} accepts.` : all.length ? 'No message is listed.' : `No other LRU sends a message.`}</p> : (
            <div ref={table} className="rcv-table">
              <table className="t" role="table" aria-label={`Messages for ${name}`}>
                <thead role="rowgroup"><tr role="row">{['Use', 'Message', 'From', <>Path to <span className="whole">{name}</span></>, <>For <span className="whole">{name}</span> it is</>].map((h, i) => <th key={i} scope="col" role="columnheader">{h}</th>)}</tr></thead>
                <tbody role="rowgroup">
                  {shown.map(({ row, held: taken }) => {
                    const step = chosen || row.subscribed || row.reasons.length ? undefined : stepFor(design, { messageId: row.message.id, device }, 'S');
                    const refused = taken ?? (step?.kind === 'refused' ? step.why : undefined);
                    const blocked = !row.subscribed && (row.reasons.length > 0 || refused !== undefined);
                    const label = `${row.name}${row.bus ? ` on ${row.bus}` : ''}`;
                    const why = `rcv-${row.key}`.replace(/\s/g, '-');
                    const unfolded = open.includes(row.key);
                    const text = row.realization && frameText(project, row.realization);
                    const m = messageOf(design, row.message.id);
                    const reader = row.subscribed ? readFor(row.message.id) : undefined;
                    const firstOfNames = row.subscribed && !named.has(row.message.id) && !!named.add(row.message.id);
                    return (
                      <Fragment key={row.key}>
                        <tr role="row" data-place={row.key} className={blocked ? 'rcv-blocked' : undefined}>
                          <td role="cell" data-label="Use"><Editing><input type="checkbox" checked={row.subscribed} disabled={blocked} aria-label={`Subscribe to ${label}`} aria-describedby={why} onChange={(e) => toggle(row, e.target.checked)} /></Editing></td>
                          <th role="rowheader" scope="row">
                            <Go to="messages" param={row.message.id}>{row.name}</Go>
                            <div><button type="button" className="btn fold rcv-signals" aria-expanded={unfolded} aria-label={`Signals of ${label}`} aria-describedby={`${why}-s`} onClick={() => setOpen(unfolded ? open.filter((k) => k !== row.key) : [...open, row.key])}><span id={`${why}-s`}>{signalNames(project, row.message.signalIds) || 'No signals'}</span></button></div>
                          </th>
                          <td role="cell" data-label="From">{row.from.length ? row.from.map((x, i) => <Fragment key={x}>{i === 0 ? '' : i === row.from.length - 1 ? ' and ' : ', '}<span className="whole">{x}</span></Fragment>) : <span className="muted">No LRU</span>}</td>
                          <td role="cell" data-label={`Path to ${name}`}>
                            {row.bus ? <>{[row.ports.join(' and '), row.bus, text!.frames].filter(Boolean).join(' · ')}<div className="muted">{text!.rate}</div></> : <span className="muted">On no bus</span>}
                            {row.silent.length > 0 && <div className="warn">Nothing arrives this way from {list(row.silent)}</div>}
                            {row.subscribed && <div><Go to="endtoend" param={name} target={pathTarget(project, name, row)} aria-label={`End to end: ${label}`}>End to end</Go></div>}
                          </td>
                          <td role="cell" data-label={`For ${name} it is`} id={why}>
                            {row.unused ? <span className="muted">Not used here: {name} is not on {row.bus}</span> : <>
                            <span className={`badge${!row.subscribed ? '' : row.reasons.length ? ' warn' : ' ok'}`}>{row.subscribed ? 'Subscribed' : row.reasons.length ? 'Unavailable' : 'Available'}</span>
                            {reader && <span className={chosen && reader !== chosen ? 'warn' : 'muted'}> for {chosen && reader !== chosen ? 'another need, ' : ''}{reader.name}</span>}
                            {row.wire?.same && <div className="muted">Same on the wire as {row.wire.input.name} expects</div>}
                            {row.wire?.accepted && differs(row.wire) && <div><span className="warn">Not as {row.wire.input.name} expects</span><WireTable project={project} wire={row.wire} what={label} back={{ label: `${name} › Receives`, row: row.key }} /></div>}
                            {row.subscribed && row.reasons.length > 0 && <div className="warn">Unavailable on this path. Repair it, or untick to remove the subscription.</div>}
                            {row.reasons.length > 0 && <Why project={project} lru={name} reasons={row.reasons} bus={row.bus} what={label} back={{ label: `${name} › Receives`, row: row.key }} />}
                            {refused && <div className="muted">{refused}</div>}
                            </>}
                          </td>
                        </tr>
                        {unfolded && <tr role="row"><td role="cell" colSpan={5}><BroughtSignals project={project} row={row} /></td></tr>}
                        {firstOfNames && m && <tr role="row" aria-label="Names in software"><td role="cell" colSpan={5}><MessageNames device={name} messageId={row.message.id} what={messageLabel(design, m)} /></td></tr>}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {listed.length > shown.length && <div className="row"><span className="muted">{shown.length} of {listed.length} listed.</span><button type="button" className="btn" onClick={() => setMost(shown.length + MORE)}>Show more</button></div>}
          {asking?.step && <SourceBar key={asking.row.key} step={asking.step} device={name} messageId={asking.row.message.id} message={asking.row.message.name} label={asking.row.name} whyNot={(i) => arrivalAt(project, asking.row.message.id, name, i).why} onInput={(input) => apply(asking.row, 'S', input)} onOwn={close} onCancel={close} />}
          {asking && !asking.step && <ConfirmRole project={project} name={asking.row.name} cell={{ messageId: asking.row.message.id, device: name }} role={asking.role} onApply={() => apply(asking.row, asking.role)} onCancel={close} />}
        </div>
      </Panel></div>
    </div>
  );
}

const Tile = ({ value, text, warn, children }: { value: ReactNode; text: string; warn?: boolean; children?: ReactNode }) => <li className={warn ? 'rcv-tile rcv-open' : 'rcv-tile'}><strong>{value}</strong><span>{text}</span>{children}</li>;
