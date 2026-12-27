import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DeviceType, PortType, Project, Signal } from '../../../core/model/types';
import { copyOfFrame, copyOfWord } from '../../lib/descriptions/duplicate';
import { blocksOf, countOf, EVERYTHING, fitsPort, look, narrows, rowsOf, unitOf, UNSTATED, type Block, type FrameRow, type Looking } from '../../../core/descriptions/find';
import type { WordDraft } from '../../lib/descriptions/entry';
import type { FrameDraft } from '../../lib/descriptions/frameEntry';
import { useView } from '../../lib/useView';
import { RowLeft } from '../ReturnBar';
import type { EntryProps } from './EntryForm';
import { earlierOf, fromWords, type Earlier } from '../../../core/supplier/kept';
import { lackingOn, portsOf, type Packing, type Sent } from '../../../core/descriptions/packings';
import { asBus, type Missing } from '../../../core/eligibility';
import { frameAddress, frameName, frameWord, placeOf } from '../../../core/frames';
import { ratesText } from '../../../core/interfaces';
import type { InstanceDesign, InterfaceRevision } from '../../../core/instances/types';
import { position } from '../../../core/layout';
import { isNumeric } from '../../../core/newSignal';
import { requiredFigure, sharedFigure, specifiedSignalFigure, specifiedStep } from '../../../core/origin';
import { addressWords, payloadRule, valueOf } from '../../../core/protocols';
import { Go } from '../../lib/router';
import { list, plural, signalById } from '../../../core/routing';
import { useProject } from '../../model/store';
import { SourcedValue } from '../instances/SourcedValue';
import { Panel } from '../ui';
import { takesWords } from '../../lib/descriptions/entry';
import { takesFrames } from '../../lib/descriptions/frameEntry';
import { MissingLinks } from './Complete';
import { Editing } from '../readOnly/Editing';
import { takeRows } from '../../lib/sheets/labelSheet';
import { fromOtherPorts } from '../../lib/descriptions/table/rows';
import type { InstanceView } from '../../lib/instances/view';
import { leaving } from '../../lib/openEdits';
import { ENTRY_EDIT } from './EntryForm';
import { PortTable } from './table/PortTable';
import { RequirementTable } from './table/RequirementTable';
import { useDone } from '../useDone';

/** What a field's note says beside where it is. Its own bit numbers are dropped, as the position is given already. */
const meaning = (detail = '') => detail.split(' · ').filter((x) => x && !/^bits? \d/.test(x)).map((x) => `, ${x}`).join('');

/** A fold of one port, word or frame, as the view keeps it. */
export interface Folds { has: (key: string) => boolean; turn: (key: string) => void }
/** Begins a word or frame as a copy. Absent where the port is not entered from. */
type Duplicate = (row: FrameRow, packing: Packing, signalId?: string) => void;
/** Opens the form of a word or frame that is there. */
type Edit = (row: FrameRow, packing: Packing) => void;

const Row = memo(function Row({ row, packing, project, folded, onFold, onDuplicate, onEdit, released, inWords, named, from }: {
  row: FrameRow; packing: Packing; project: Project; folded: boolean; onFold: (key: string) => void;
  onDuplicate?: Duplicate; onEdit?: Edit; released: boolean; inWords: boolean; /** Some frame of the table has a name, so names have a column. */ named: boolean;
  /** Which row of a supplier's sheet each signal is from. */ from?: Earlier['from'];
}) {
  const f = row.frame;
  const bus = packing.protocols.length === 1 ? asBus(packing.protocols[0]) : undefined;
  const words = addressWords(bus);
  const sized = !(bus && valueOf(payloadRule(bus.protocol))?.fixed);
  const what = row.name;
  const address = <SourcedValue figure={sharedFigure(f, 'address', true, bus)} mono />;
  const other = f.layout?.fields.filter((x) => !x.signalId && !(Array.isArray(x.code) ? x.code : x.code ? [x.code] : []).some((c) => c.signalId)) ?? [];
  const ids = [...new Set([...(f.signalIds ?? []), ...(f.layout?.fields.flatMap((x) => (x.signalId ? [x.signalId] : [])) ?? [])])];
  const fold = <button type="button" className="btn fold inst-small" aria-expanded={!folded} aria-label={`Details of ${what}`} onClick={() => onFold(row.key)}>{plural(ids.length, 'signal')}</button>;
  const several = row.signalIds.length > 1;
  return (
    <tr data-frame={f.id} data-row={row.key} tabIndex={-1}>
      {words.isName || !named ? <th scope="row">{address}{frameAddress(bus, f) === undefined && <div className="mono muted">{f.id}</div>}</th> : <><th scope="row">{frameName(bus, f) || <span className="mono muted">{f.id}</span>}</th><td>{address}</td></>}
      <td><SourcedValue figure={sharedFigure(f, 'rate', true, bus)} /></td>
      {sized && <td>{f.payloadBytes === undefined ? <span className="muted">Not stated</span> : plural(f.payloadBytes, 'byte')}</td>}
      <td>
        {fold}
        {!folded && ids.map((id) => {
          const s = signalById(project, id);
          const place = placeOf(f.layout, id);
          const source = from?.get(`${f.id}/${id}`);
          const step = s && isNumeric(s.type) ? specifiedStep(s, f, true) : undefined;
          return (
            <div key={id}>
              <Go to="signals" param={id}>{s?.name ?? id}</Go>{' '}
              {place && f.layout ? <span className="muted">{position(f.layout, place.field)}</span> : <span className="warn">no bits</span>}
              {step?.text !== undefined && <span className="desc-step"> <SourcedValue figure={step} label="step" /></span>}
              {source && <div className="muted" style={{ overflowWrap: 'anywhere' }}>{fromWords(source)}</div>}
            </div>
          );
        })}
      </td>
      <td>{folded ? <span className="muted">Folded</span> : other.length ? other.map((x) => <div key={x.tag}>{x.name} <span className="muted">{f.layout ? position(f.layout, x) : ''}{meaning(x.detail)}</span></div>) : <span className="muted">None</span>}</td>
      {onDuplicate && <td>
        <Editing><button type="button" className="btn inst-small" disabled={!onEdit} aria-describedby={onEdit ? undefined : 'desc-sends-released'} aria-label={`Edit ${what}`} onClick={() => onEdit?.(row, packing)}>Edit</button> {several ? (
          // One control for the frame and each of its signals. A word is entered with one signal, so it is not copied as a whole.
          <select className="desc-dup" value="" disabled={released} aria-describedby={released ? 'desc-sends-released' : undefined} aria-label={`Duplicate ${what}`} onChange={(e) => onDuplicate(row, packing, e.target.value === '*' ? undefined : e.target.value)}>
            <option value="" disabled>Duplicate…</option>
            {!inWords && <option value="*">The whole frame</option>}
            {ids.map((id) => <option key={id} value={id}>{signalById(project, id)?.name ?? id}</option>)}
          </select>
        ) : <button type="button" className="btn inst-small" disabled={released} aria-describedby={released ? 'desc-sends-released' : undefined} aria-label={`Duplicate ${what}`} onClick={() => onDuplicate(row, packing)}>Duplicate</button>}</Editing>
      </td>}
    </tr>
  );
});

/** What is packed, as rows of frames or words. */
function Frames({ packing, rows, folds, onDuplicate, onEdit, released, from }: { from?: Earlier['from']; packing: Packing; rows: FrameRow[]; folds: Folds; onDuplicate?: Duplicate; onEdit?: Edit; released: boolean }) {
  const { project } = useProject();
  const protocol = packing.protocols.length === 1 ? packing.protocols[0] : undefined;
  const bus = protocol === undefined ? undefined : asBus(protocol);
  const words = addressWords(bus);
  const unit = frameWord(bus);
  // A protocol that fixes the length, as a word of 32 bits, has nothing to state.
  const sized = !(bus && valueOf(payloadRule(bus.protocol))?.fixed);
  const named = !words.isName && rows.some((row) => frameName(bus, row.frame));
  const title = `${words.isName ? 'Word' : 'Frame'}s of ${packing.encoding.name ?? protocol ?? packing.encoding.id}`;
  return (
    <div className="scroll-x">
      <table className="t" aria-label={title}>
        <thead><tr>
          {named && <th scope="col">{unit}</th>}<th scope="col">{words.title}</th>
          <th scope="col">Rate</th>{sized && <th scope="col">Payload</th>}<th scope="col">Signals and bits</th><th scope="col">Other bits</th>{onDuplicate && <th scope="col"><span className="sr-only">Edit or copy</span></th>}
        </tr></thead>
        <tbody>
          {rows.map((row) => <Row key={row.key} row={row} packing={packing} project={project} folded={folds.has(row.key)} onFold={folds.turn} onDuplicate={onDuplicate} onEdit={onEdit} released={released} inWords={unit === 'word'} named={named} from={from} />)}
        </tbody>
      </table>
    </div>
  );
}

const speed = (x: PortType) => [x.protocol, x.variant, x.direction?.toLowerCase(), x.rates?.length ? ratesText(x.rates) : undefined].filter(Boolean).join(' · ');

/** Where a signal is in the packings of its message, by port: "A429-TX1 label 206, bits 11–29". */
function OnTheWire({ sent, signalId }: { sent: Sent; signalId: string }) {
  const places = sent.packings.flatMap((p) => {
    const bus = p.protocols.length === 1 ? asBus(p.protocols[0]) : undefined;
    return p.encoding.frames.flatMap((f) => {
      const x = placeOf(f.layout, signalId);
      return x && f.layout ? [{ key: `${p.encoding.id} ${f.id}`, text: `${list(p.ports) || p.encoding.name || 'No port'} ${frameName(bus, f) || frameAddress(bus, f) || frameWord(bus)}, ${position(f.layout, x.field)}` }] : [];
    });
  });
  return places.length ? <>{places.map((x) => <div key={x.key}>{x.text}</div>)}</> : <span className="muted">No place in a frame yet</span>;
}

/** The logical layer of one message: what each signal is, with where each figure comes from. */
function Signals({ sent, only }: { sent: Sent; only?: Set<string> }) {
  const { project } = useProject();
  const m = sent.message!;
  const signalIds = only ? m.signalIds.filter((id) => only.has(id)) : m.signalIds;
  const figure = (s: Signal, x: 'rate' | 'range' | 'resolution') => (isNumeric(s.type) || x === 'rate' ? <SourcedValue figure={requiredFigure(s, x)} /> : <span className="muted">Not applicable</span>);
  return (
    <div>
      <h3>Signals of <Go to="messages" target={{ definition: ownerOf(project.records?.definitions, m.id), revision: m.id }}>{m.name} {m.label}</Go></h3>
      {signalIds.length === 0 ? <p className="muted">{m.signalIds.length ? 'None of its signals is in what is shown.' : 'It has no signals.'}</p> : (
        <div className="scroll-x">
          <table className="t" aria-label={`Signals of ${m.name}`}>
            <thead><tr><th scope="col">Signal</th><th scope="col">Type, unit</th><th scope="col">Required range</th><th scope="col">Required resolution</th><th scope="col">Required rate</th><th scope="col">Specified delay</th><th scope="col">On the wire</th></tr></thead>
            <tbody>
              {signalIds.map((id) => {
                const s = signalById(project, id);
                if (!s) return <tr key={id}><th scope="row"><span className="error">{id} (does not exist)</span></th><td colSpan={6} /></tr>;
                return (
                  <tr key={id}>
                    <th scope="row"><Go to="signals" param={id}>{s.name}</Go><div className="mono muted">{id}</div></th>
                    <td>{s.type}{isNumeric(s.type) && (s.unit ? ` · ${s.unit}` : <div className="muted">no unit is stated</div>)}{s.type === 'enum' && <div className="muted">{list(s.enumValues?.filter((v) => !v.reserved).map((v) => v.name) ?? []) || 'no values'}</div>}</td>
                    <td>{figure(s, 'range')}</td>
                    <td>{figure(s, 'resolution')}</td>
                    <td>{figure(s, 'rate')}</td>
                    <td><SourcedValue figure={specifiedSignalFigure(s, 'sourceDelay')} /></td>
                    <td><OnTheWire sent={sent} signalId={id} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const ownerOf = (definitions: InstanceDesign['definitions'] | undefined, revision: string) => definitions?.find((x) => x.revisions.some((r) => r.id === revision))?.id;

/** The box that has the focus keeps it, and the page its place: only rows change. */
function Finding({ looking, onChange, protocols, directions, said, children }: {
  looking: Looking; onChange: (x: Looking) => void; protocols: string[]; directions: string[]; said: string; children: ReactNode;
}) {
  const set = (change: Partial<Looking>) => onChange({ ...looking, ...change });
  return (
    <div className="stack">
      <div className="row desc-find">
        <label className="field"><span>Search</span><input type="search" value={looking.search} placeholder="Label, frame ID or signal" onChange={(e) => set({ search: e.target.value })} /></label>
        <label className="field"><span>Protocol</span>
          <select value={looking.protocol} onChange={(e) => set({ protocol: e.target.value })}>
            <option value="">Any</option>
            {protocols.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label className="field"><span>Direction of the port</span>
          <select value={looking.direction} onChange={(e) => set({ direction: e.target.value })}>
            <option value="">Any</option>
            {directions.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label className="desc-check"><input type="checkbox" checked={looking.incomplete} onChange={(e) => set({ incomplete: e.target.checked })} /> Incomplete only</label>
        {narrows(looking) && <button type="button" className="btn" onClick={() => onChange(EVERYTHING)}>Show all</button>}
      </div>
      <div className="row">{children}</div>
      <p role="status" className="muted">{said}</p>
    </div>
  );
}

/** What the unit sends: by port, then word or frame, then signal. */
export function Sends({ view, revision, type, place, sent, onAdd, onEdit, onRevisions, onDescribe, onTable }: {
  view: InstanceView;
  /** Absent while the description says only its ports. */
  revision?: InterfaceRevision;
  type?: DeviceType; sent: Sent[];
  /** Where the view keeps what is searched, filtered and folded. */
  place: string;
  /** Opens the form of a word or a frame on a port, empty or as a copy. Absent without a part that has the ports. */
  onAdd?: (port: string, more?: { message: string; copy: EntryProps['copy'] }) => void;
  /** Opens the form of a word or frame that is there. Absent in a released revision that has a newer one. */
  onEdit?: (port: string, name: string, at: { output: string; encoding: string; frame: string }) => void;
  /** Opens the form of the whole specification, while there is none. */
  onDescribe: () => void;
  /** Leads to where a new revision is made. */
  onRevisions: () => void;
  /** A table is opened, so that the form of one word or frame is closed. */
  onTable: () => void;
}) {
  const d = view.design;
  const { project } = useProject();
  const all = useMemo(() => (revision ? portsOf(d, revision, type) : type?.ports ?? []), [d, revision, type]);
  const ports = useMemo(() => all.filter((x) => x.direction !== 'Receive' && (x.direction === 'Transmit' || takesWords(x) || takesFrames(x) || sent.some((s) => s.ports.includes(x)))), [all, sent]);
  const released = revision?.state === 'released';
  const [looking, setLooking] = useView<Looking>(`${place}/looking`, EVERYTHING);
  const [folded, setFolded] = useView<string[]>(`${place}/folded`, []);
  const blocks = useMemo(() => blocksOf(project, ports, sent), [project, ports, sent]);
  const shown = useMemo(() => look(blocks, looking), [blocks, looking]);
  const narrowed = narrows(looking);

  // Folds are turned by a function that stays the same, so that a row is drawn again only when it changes.
  const latest = useRef({ folded, onAdd, onEdit, project });
  latest.current = { folded, onAdd, onEdit, project };
  const turn = useCallback((key: string) => setFolded(latest.current.folded.includes(key) ? latest.current.folded.filter((k) => k !== key) : [...latest.current.folded, key]), [setFolded]);
  const closed = useMemo(() => new Set(folded), [folded]);
  const folds: Folds = { has: (k) => closed.has(k), turn };

  const duplicate = useCallback((row: FrameRow, packing: Packing, signalId?: string) => {
    const { onAdd: add, project: p } = latest.current;
    const port = ports.find((x) => x.id === row.port)!;
    const words = takesWords(port);
    const name = signalId ? signalById(p, signalId)?.name ?? signalId : row.name;
    const made = words
      ? copyOfWord(p, port, row.frame, signalId ?? row.signalIds[0], row.signalIds.length === 1)
      : copyOfFrame(p, port, row.frame, signalId ? [signalId] : row.signalIds);
    if ('why' in made) return setRefused(`${name} cannot be duplicated. ${made.why}`);
    setRefused('');
    add!(port.id, {
      message: row.output,
      copy: {
        ...(words ? { word: made.draft as Partial<WordDraft> } : { frame: made.draft as Partial<FrameDraft> }),
        note: `A copy of ${name}. Give it its own ${words ? 'label' : 'frame ID'}. Each signal is a new one that needs a name, or choose one that exists to share it. Only what is shown here is copied.`,
      },
    });
  }, [ports]);
  const change = useCallback((row: FrameRow, packing: Packing) => { setRefused(''); latest.current.onEdit!(row.port, row.name, { output: row.output, encoding: packing.encoding.id, frame: row.frame.id }); }, []);
  const [refused, setRefused] = useState('');
  /** The table that is open: of a port, or of what the signals require. */
  const [table, setTable] = useState<{ port: string; paste: boolean; n: number; text?: string } | 'requirements'>();
  const [tabled, setTabled] = useDone();
  const opener = useRef<HTMLElement>(null);
  const openTable = (next: NonNullable<typeof table>) => {
    const from = document.activeElement as HTMLElement;
    leaving(() => { opener.current = from; setTabled(''); onTable(); setTable(next); }, ENTRY_EDIT);
  };
  // Rows of a file that the import sent here.
  useEffect(() => { const got = onAdd && revision?.state !== 'released' ? takeRows(type?.id) : undefined; if (got) setTable({ port: got.port, paste: true, n: Date.now(), text: got.text }); }, []);
  const closeTable = () => { setTable(undefined); opener.current?.focus(); };
  const tableDone = (said: string) => { setTabled(said); closeTable(); };
  const add = (port: string) => leaving(() => { setTable(undefined); onAdd!(port); }, ENTRY_EDIT);

  // A row that the search or a filter hides after an edit, or that an edit adds out of sight, is said. Kept in the view, as the edit may be made on another screen.
  const [seen, setSeen] = useView<{ of: string; all: string[]; shown: string[] } | undefined>(`${place}/seen`, undefined);
  const of = JSON.stringify(looking);
  const keys = useMemo(() => rowsOf(blocks).map((r) => r.key), [blocks]);
  const visible = useMemo(() => new Set(rowsOf(shown).map((r) => r.key)), [shown]);
  const left = useMemo(() => {
    if (!narrowed || seen?.of !== of) return undefined;
    const had = new Set(seen.shown), known = new Set(seen.all);
    return rowsOf(blocks).find((r) => !visible.has(r.key) && (had.has(r.key) || !known.has(r.key)));
  }, [narrowed, seen, of, blocks, visible]);
  useEffect(() => {
    if (left) return;
    const next = { of, all: keys, shown: [...visible] };
    if (JSON.stringify(next) !== JSON.stringify(seen)) setSeen(next);
  }, [left, of, keys, visible, seen, setSeen]);
  const rowsArea = useRef<HTMLDivElement>(null);
  const show = (row: FrameRow) => {
    setLooking(EVERYTHING);
    setFolded(folded.filter((k) => k !== row.key && k !== `port ${row.port}`));
    // Drawn by then.
    setTimeout(() => [...rowsArea.current?.querySelectorAll<HTMLElement>('[data-row]') ?? []].find((x) => x.dataset.row === row.key)?.focus(), 0);
  };

  const [one, many] = unitOf(blocks);
  const total = useMemo(() => countOf(blocks), [blocks]);
  const count = countOf(shown);
  const said = !narrowed ? `${total} ${total === 1 ? one : many}.`
    : `Showing ${count} of ${total} ${total === 1 ? one : many}. ${count < total ? 'The search and filters hide the others.' : 'Nothing is hidden.'}`;

  const owner = revision && d.interfaces.find((x) => x.revisions.some((r) => r.id === revision.id));
  const message = (b: Block) => {
    const { sent: s, port } = b;
    const lacking: Missing[] = port ? lackingOn(project, s, port) : [];
    const entered = !!onAdd && !!port && (takesWords(port) || takesFrames(port));
    const from = owner && port ? earlierOf(owner, revision!.id, port.id).from : undefined;
    return (
      <div key={s.output.id} className="desc-output">
        <h3>{s.message && port && !takesWords(port) && !takesFrames(port) ? <Go to="messages" target={{ definition: ownerOf(project.records?.definitions, s.message.id), revision: s.message.id }}>{s.message.name} {s.message.label}</Go> : s.message ? <>{s.message.name} {s.message.label}</> : <span className="error">{s.output.definition} (does not exist)</span>}{!s.output.required && <span className="muted"> optional</span>}</h3>
        {s.unknown.length > 0 && <p className="warn">It names {list(s.unknown)}, which {s.unknown.length === 1 ? 'is no port' : 'are no ports'} of this hardware.</p>}
        {b.packings.filter((x) => !narrowed || x.rows.length).map((x) => (
          <div key={x.packing.encoding.id}>
            {x.packing.protocols.length !== 1 && <p className="muted">No record says for which protocol {x.packing.encoding.name ?? x.packing.encoding.id} is.</p>}
            <Frames packing={x.packing} rows={x.rows} folds={folds} onDuplicate={entered ? duplicate : undefined} onEdit={onEdit && change} released={released} from={from} />
          </div>
        ))}
        {!b.packings.length && port && s.message && (port.protocol && lacking.length ? <p className="warn">No frame yet for this port: <MissingLinks missing={lacking} /></p> : <p className="muted">Its channel and scaling come with the installed LRU.</p>)}
        {b.packings.length > 0 && lacking.length > 0 && <p className="warn">Missing: <MissingLinks missing={lacking} /></p>}
      </div>
    );
  };
  const entry = !!onAdd && ports.some((x) => takesWords(x) || takesFrames(x));
  // A port that cannot send is named too, so that it is not looked for.
  const receiveOnly = !narrowed && type && all.filter((x) => x.direction === 'Receive').map((port) => (
    <div key={port.id} className="muted">{port.id} only receives.<Editing> <Go to="descriptions" target={{ type: type.id }}>Edit ports</Go> to send through it.</Editing></div>
  ));
  if (!sent.length && !entry) return <Panel title="Sends"><p className="muted">It sends nothing yet.</p>{receiveOnly}</Panel>;
  const nowhere = shown.filter((b) => !b.port);
  // The signals of what is shown, by message.
  const signalsShown = (s: Sent) => (narrowed ? new Set(shown.filter((b) => b.sent.message === s.message).flatMap((b) => (b.packings.some((p) => p.rows.length) ? rowsOf([b]).flatMap((r) => r.signalIds) : s.message!.signalIds))) : undefined);
  const listed = sent.filter((s, i) => s.message && sent.findIndex((y) => y.message === s.message) === i && (!narrowed || shown.some((b) => b.sent.message === s.message)));
  const unlisted = narrowed ? new Set(sent.flatMap((s) => s.message?.signalIds ?? [])).size - new Set(listed.flatMap((s) => [...signalsShown(s) ?? []])).size : 0;
  const listedSignals = listed.reduce((n, s) => n + (signalsShown(s)?.size ?? 0), 0);
  const allSignals = sent.filter((s, i) => s.message && sent.findIndex((y) => y.message === s.message) === i).reduce((n, s) => n + s.message!.signalIds.length, 0);
  return (
    <>
      <Panel title="Sends" note="By port, then word or frame, then signal">
        <div className="stack" ref={rowsArea}>
          <p aria-live="polite" className={tabled ? 'ok' : 'sr-only'}>{tabled}</p>
          {!revision && <div>So far only the part and its ports are described. <Editing><button type="button" className="sig-link" onClick={onDescribe}>Say what it sends and needs</button></Editing></div>}
          {entry && released && <p id="desc-sends-released" className="muted">Revision {revision.label} is released and cannot be changed. Make a new revision under Revisions. <button type="button" className="sig-link" onClick={onRevisions}>Open Revisions</button></p>}
          {sent.length > 0 && (
            <Finding looking={looking} onChange={setLooking} said={said} protocols={[...new Set(ports.map((x) => x.protocol))]} directions={[...new Set(ports.map((x) => x.direction ?? UNSTATED))]}>
              <button type="button" className="btn" onClick={() => setFolded([...ports.map((x) => `port ${x.id}`), ...keys])}>Collapse all</button>
              <button type="button" className="btn" onClick={() => setFolded([])}>Expand all</button>
              <button type="button" className="btn" onClick={() => setFolded(keys)}>Collapse {many}</button>
            </Finding>
          )}
          {left && <RowLeft action={`Show the ${left.unit}`} why={`${left.name[0].toUpperCase()}${left.name.slice(1)} is not shown: the search or a filter hides it.`} onShow={() => show(left)} />}
          {refused && <p className="warn" role="alert">{refused}</p>}
          {ports.map((port) => {
            const mine = shown.filter((b) => b.port === port);
            // A port that a filter rules out is left out, and so is one with nothing that answers the search or is incomplete.
            const tabledHere = !!table && table !== 'requirements' && table.port === port.id;
            if (!tabledHere && (!fitsPort(port, looking) || ((looking.search.trim() || looking.incomplete) && !mine.length))) return null;
            const key = `port ${port.id}`;
            const open = !closed.has(key);
            return (
              <section key={port.id} aria-label={`Port ${port.id}`} className="stack">
                <h3 className="desc-port">
                  <button type="button" className="btn fold inst-small" aria-expanded={open} aria-label={`Contents of port ${port.id}`} onClick={() => turn(key)}>Port {port.id}</button> <span className="muted">{speed(port)}{!open && ` · ${countOf(mine)} ${unitOf(mine)[countOf(mine) === 1 ? 0 : 1]} folded`}</span>
                  {onAdd && (takesWords(port) || takesFrames(port)) && <Editing><button type="button" className="btn" aria-label={`Add ${takesWords(port) ? 'word' : 'frame'} on ${port.id}`} disabled={released} aria-describedby={released ? 'desc-sends-released' : undefined} onClick={() => add(port.id)}>Add {takesWords(port) ? 'word' : 'frame'}</button></Editing>}
                  {onAdd && !released && (takesWords(port) || takesFrames(port)) && <Editing>
                    {revision && fromOtherPorts(project, d, revision, port).length > 0 && <button type="button" className="btn" aria-label={`Add from another port on ${port.id}`} onClick={() => openTable({ port: port.id, paste: false, n: Date.now() })}>Add from another port...</button>}
                    <button type="button" className="btn" aria-label={`Paste rows on ${port.id}`} onClick={() => openTable({ port: port.id, paste: true, n: Date.now() })}>Paste rows</button>
                  </Editing>}
                </h3>
                {tabledHere && !released && (
                  <PortTable key={(table as { n: number }).n} view={view} place={{ type: type!, port, ...(revision ? { revisionId: revision.id } : {}) }} paste={(table as { paste: boolean }).paste} start={(table as { text?: string }).text} onClose={closeTable} onDone={tableDone} />
                )}
                {open && (mine.length ? mine.map(message) : <p className="muted">Nothing is sent through it.</p>)}
              </section>
            );
          })}
          {receiveOnly}
          {nowhere.length > 0 && <section aria-label="No port chosen" className="stack"><h3 className="desc-port">No port chosen</h3>{nowhere.map(message)}</section>}
          {narrowed && !shown.length && <p className="muted">Nothing answers the search and filters.</p>}
        </div>
      </Panel>
      {listed.length > 0 && <Panel title="Signals" note={narrowed ? `The logical layer. Showing ${listedSignals} of ${allSignals} signals` : 'The logical layer, shared by every port'}>
        <div className="stack">
          <div className="row"><Editing><button type="button" className="btn" onClick={() => openTable('requirements')}>Edit requirements</button></Editing></div>
          {table === 'requirements' && <RequirementTable signalIds={[...new Set(sent.flatMap((s) => s.message?.signalIds ?? []))]} unlisted={unlisted} onClose={closeTable} onDone={tableDone} />}
          {listed.map((s) => <Signals key={s.output.id} sent={s} only={signalsShown(s)} />)}
        </div>
      </Panel>}
    </>
  );
}
