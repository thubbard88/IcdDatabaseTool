import { useMemo, useRef, useState } from 'react';
import { projectWith } from '../../../core/editRecords';
import { trialIds } from '../../../core/instances/sharedEdit';
import type { InterfaceDefinition } from '../../../core/instances/types';
import { definitionRevision, deviceName, interfaceRevision } from '../../../core/instances/values';
import { list, plural } from '../../../core/routing';
import { readFile, type ReadFile } from '../../../core/sheets/files';
import { compare, idsBefore, noDecisions, type Decisions } from '../../../core/supplier/compare';
import { heldOn } from '../../../core/supplier/held';
import { earlierOf } from '../../../core/supplier/kept';
import { sameSource, sourceOf, type Source } from '../../../core/supplier/source';
import type { InstanceView } from '../../lib/instances/view';
import { moveAll } from '../../lib/library/affected';
import { applied } from '../../lib/openEdits';
import { INTERFACE_EDIT } from '../../lib/router';
import { saveFile } from '../../lib/saveFile';
import type { Brought } from '../../lib/supplier/bring';
import { makeDraft, takesDraft, type DraftOrder } from '../../lib/supplier/draft';
import { comparisonCsv } from '../../lib/supplier/list';
import { changesToo, leftBehind, portsToCompare } from '../../lib/supplier/ports';
import { likelySheet, readSheet } from '../../lib/supplier/read';
import { useOutcome } from '../../model/analysis';
import { Findings } from '../instances/Findings';
import { ReleaseHere } from '../instances/ReleaseHere';
import { useReviewBox } from '../instances/ReviewParts';
import { Problems } from '../instances/Revisions';
import { AffectedBy } from '../library/AffectedBy';
import { Editing } from '../readOnly/Editing';
import { useUnapplied } from '../Unapplied';
import { UntilChecked } from '../UntilChecked';
import { DifferenceList } from './DifferenceList';
import { FileButton, SheetChoice, type Choice } from './SheetChoice';
import '../guided/guided.css';
import '../instances/installation.css';

const today = (): string => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const NONE = noDecisions();
/** LRUs named in a heading. The rest are counted. */
const NAMED = 6;

/** The next workbook of a supplier against what a description sends: what differs, what it would touch, and then the draft revision as one edit. */
export function SupplierReview({ view, owner, brought, onDone, onCancel }: { view: InstanceView; owner: InterfaceDefinition; brought?: Brought; /** The draft revision. */ onDone: (revision: string, said: string) => void; onCancel: () => void }) {
  const { design, project } = view;
  const box = useReviewBox();
  const r = owner.revisions.at(-1)!;
  const { type, ports } = useMemo(() => portsToCompare(project, design, r), [project, design, r]);
  const [file, setFile] = useState<ReadFile | undefined>(brought?.file);
  const [refused, setRefused] = useState<string[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [workbook, setWorkbook] = useState<{ name: string; file?: ReadFile; error?: string }>();
  const [decided, setDecided] = useState<Decisions>(NONE);
  const start = (f: ReadFile | undefined, port: string, sheet?: number): Choice => {
    const at = ports.find((x) => x.id === port);
    const names = at ? heldOn(project, design, r, at).map((h) => h.called) : [];
    const was = f && sourceOf(r.description, port);
    // The same file again is the same document.
    const same = was?.sum === f?.sum ? was : undefined;
    return { port, sheet: sheet ?? (f && at ? Math.max(0, likelySheet(f.grids, at, names)) : 0), mapped: {}, document: same?.document ?? was?.document ?? '', revision: same?.revision ?? '', output: '', bytes: '8' };
  };
  const [choice, setChoice] = useState<Choice>(() => start(brought?.file, brought?.port ?? (ports.length === 1 ? ports[0].id : ''), brought?.sheet));
  const [day] = useState(today);
  // The revision has to be released first. It is done here, so that the answers stay.
  const [releasing, setReleasing] = useState(false);
  const [released, setReleased] = useState('');
  const line = useRef<HTMLSpanElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  const port = ports.find((x) => x.id === choice.port);
  const grid = file?.grids[choice.sheet];
  const held = useMemo(() => (port ? heldOn(project, design, r, port) : []), [project, design, r, port]);
  const read = useMemo(() => (grid && port ? readSheet(grid, port, choice.mapped, choice.counts, held) : undefined), [grid, port, choice.mapped, choice.counts, held]);
  const others = useMemo(() => (file && port ? file.grids.flatMap((g, i) => (i !== choice.sheet && readSheet(g, port)?.rows.length ? [g.hidden ? `${g.name} (hidden)` : g.name] : [])) : []), [file, port, choice.sheet]);
  const before = useMemo(() => {
    if (!workbook?.file || !port) return undefined;
    const at = likelySheet(workbook.file.grids, port, held.map((h) => h.called));
    const rows = at < 0 ? undefined : readSheet(workbook.file.grids[at], port, {}, undefined, held)?.rows;
    return idsBefore(held, rows ?? []);
  }, [workbook, port, held]);
  const earlier = useMemo(() => (port ? earlierOf(owner, r.id, port.id) : undefined), [owner, r, port]);
  const comparison = useMemo(() => (read && port ? compare(project, port, held, read.rows, decided, before, earlier) : undefined), [project, port, held, read, decided, before, earlier]);

  const also = useMemo(() => (comparison && port ? changesToo(r, type?.ports ?? [], port, comparison, held) : []), [comparison, port, r, type, held]);
  const apart = useMemo(() => (comparison && decided.scope === 'partial' ? leftBehind(comparison, held) : []), [comparison, decided.scope, held]);

  const source: Source | undefined = file && grid && { document: choice.document, revision: choice.revision, file: file.name, sheet: grid.name, sum: file.sum, date: day };
  const wait = takesDraft(design, r.id);
  const fresh = comparison?.rows.some((x) => x.state === 'new');
  const outputs = useMemo(() => r.outputs.filter((o) => held.some((h) => h.output === o.id)).map((output) => ({ output, name: definitionRevision(design, output.definition)?.name ?? output.definition })), [r, held, design]);
  const output = outputs.length === 1 ? outputs[0].output.id : choice.output;
  const known = !!source && !!port && sameSource(sourceOf(r.description, port.id), source);
  const anything = !!comparison && (comparison.differs || !known);
  const ready = !!decided.scope && !!comparison && !comparison.open && anything && !wait;
  const { bytes } = choice;
  // Without the document number, so that typing it does not lay out all words again.
  const order = useMemo((): DraftOrder | undefined => (ready && type && port && file && grid ? { project, revisionId: r.id, type, port, held, comparison: comparison!, output, bytes, accepted: decided.short, source: { document: '', revision: '', file: file.name, sheet: grid.name, sum: file.sum, date: day } } : undefined),
    [ready, type, port, file, grid, project, r, held, comparison, output, bytes, decided.short, day]);
  const trial = useMemo(() => {
    if (!order) return undefined;
    const made = makeDraft(design, order, trialIds());
    const ok = !made.problems.length && made.revision !== undefined;
    return { ...made, project: ok ? projectWith(project, made.design) : undefined, move: ok ? moveAll(made.design, made.revision!) : undefined };
  }, [order, design, project]);
  const outcome = useOutcome(project, trial?.project);

  const changed = Object.keys(decided.answers).length + Object.keys(decided.out).length + Object.keys(decided.keep).length + Object.keys(decided.gone).length + Object.keys(decided.short).length > 0;
  useUnapplied(INTERFACE_EDIT, `the comparison with ${file?.name ?? 'a workbook'}`, changed, onCancel);

  const open = async (f: File, use: (x: ReadFile) => void, fail: (why: string) => void) => {
    try { use(await readFile(f.name, new Uint8Array(await f.arrayBuffer()))); } catch (e) { fail(e instanceof Error ? e.message : String(e)); }
  };
  const take = (f: File) => void open(f, (x) => { setRefused([]); setFailed([]); setFile(x); setDecided(NONE); setChoice(start(x, choice.port)); }, (why) => { setFile(undefined); setRefused([why]); });
  const choose = (x: Partial<Choice>) => {
    const other = x.port !== undefined || x.sheet !== undefined;
    // An answer is about a row of this sheet and a signal of this port.
    if (other) setDecided((y) => ({ ...NONE, scope: y.scope }));
    // Another reading of the columns or the bits gives other values, so an answer about them does not hold.
    else if (x.mapped || x.counts !== undefined) setDecided((y) => ({ ...NONE, scope: y.scope }));
    setChoice((y) => (x.port !== undefined ? start(file, x.port) : { ...y, ...x }));
  };
  const apply = () => {
    if (!order || !source) return;
    let made: string | undefined;
    const done = view.run((d, newId) => { const x = makeDraft(d, { ...order, source }, newId); made = x.revision; return x; });
    setFailed(done.problems);
    if (done.problems.length || !made) return;
    applied(INTERFACE_EDIT);
    const now = interfaceRevision(done.design, made)!;
    onDone(made, `${now.name} ${now.label} is a draft from ${file!.name}. No LRU uses it yet. Undo takes it back.`);
  };
  const missing = !file ? '' : !port ? 'Choose the port' : !read ? '' : !decided.scope ? 'Choose what the sheet lists' : comparison?.open ? `${comparison.open} to settle` : trial?.wrong.length ? `${plural(trial.wrong.length, 'point')} to settle` : '';
  const again = !!decided.scope && !!comparison && !comparison.open && !anything;
  return (
    <section ref={box} tabIndex={-1} className="callout stack" aria-label="Compare with a supplier workbook" onKeyDown={(e) => { if (e.key === 'Escape' && !changed) onCancel(); }}>
      <h3>Compare {r.name} {r.label} with a supplier workbook</h3>
      <p>Take one sheet for one port. You see what differs, and choose. Nothing changes until you press Make draft revision.</p>
      {wait && <p className="warn">{wait}</p>}
      <FileButton label={file ? 'Choose another workbook' : 'Choose the workbook'} name={file?.name} hint="An .xlsx workbook or a CSV file" onFile={take} />
      <Problems title="The file was not read" problems={refused} />
      {file && (
        <SheetChoice file={file} read={read} choice={{ ...choice, output }} scope={decided.scope} ports={ports} outputs={fresh ? outputs.map((o) => ({ ...o, fresh: true })) : []}
          before={workbook && { name: workbook.name, text: workbook.error ?? `${plural(before?.size ?? 0, 'ID')} found in the description.` }} knows={[...earlier?.from.values() ?? []].filter((x) => x.id).length}
          others={others} onChoice={choose} onScope={(scope) => setDecided((x) => ({ ...x, scope }))} onBefore={(f) => void open(f, (x) => setWorkbook({ name: f.name, file: x }), (error) => setWorkbook({ name: f.name, error }))} />
      )}
      {file && port && !read && <p role="status" className="error">No row of this sheet can be its headings. It needs a column with the names of the signals and one with their {port.protocol === 'ARINC 429' ? 'labels' : 'frame IDs'}.</p>}
      {comparison && read && file && grid && (
        <>
          <p role="status">{plural(read.rows.length, 'row')} in the sheet, {plural(held.length, 'signal')} on {port!.id}.{decided.scope === 'partial' && comparison.unlisted > 0 && ` ${plural(comparison.unlisted, 'signal')} ${comparison.unlisted === 1 ? 'is' : 'are'} not in the sheet and ${comparison.unlisted === 1 ? 'stays' : 'stay'}.`}</p>
          {again ? <p role="status" className="ok">Nothing differs, and {r.label} names this sheet already. There is nothing to apply.</p> : ready && !comparison.differs ? <p role="status">Nothing differs. A draft would only name this document.</p> : null}
          {also.length > 0 && <p className="warn">{list(also)} {also.length === 1 ? 'sends' : 'send'} the same messages. What you take from the sheet changes there too.</p>}
          {apart.length > 0 && <p className="warn">{list(apart.length > NAMED ? [...apart.slice(0, NAMED), `${apart.length - NAMED} more`] : apart)}: only {apart.length === 1 ? 'this signal gets' : 'these signals get'} another {port!.protocol === 'ARINC 429' ? 'label' : 'ID'}. The others of the same {port!.protocol === 'ARINC 429' ? 'word' : 'frame'} are not in the sheet and stay where they are.</p>}
          <DifferenceList comparison={comparison} wrong={trial?.wrong ?? []} short={trial?.short ?? []} decided={decided} decide={setDecided} />
          <div className="muted">What the aircraft requires of a signal stays as it is: its range, rate, resolution, accuracy and unit. The draft keeps the row of each value, the ID of the supplier, and why you left a row out. You can save the whole comparison beside the workbook too. <UntilChecked><button type="button" className="btn" onClick={() => saveFile(`${file.name.replace(/\.[^.]*$/, '')}-comparison.csv`, comparisonCsv(comparison, { ...source!, port: port!.id }))}>Save the comparison…</button></UntilChecked></div>
        </>
      )}
      {trial?.wrong.some((w) => !w.key) && <Problems title="Something is open" problems={trial.wrong.filter((w) => !w.key).map((w) => w.text)} />}
      {trial && !trial.wrong.length && trial.problems.length > 0 && <Problems title="No draft can be made" problems={trial.problems} />}
      {trial?.project && (
        <>
          <Findings of={outcome} />
          {trial.move?.design ? <AffectedBy before={trial.design} after={trial.move.design} title={`If ${list(trial.move.devices.length > NAMED ? [...trial.move.devices.slice(0, NAMED).map((id) => deviceName(design, id)), `${trial.move.devices.length - NAMED} more`] : trial.move.devices.map((id) => deviceName(design, id)))} moved to the draft`} />
            : <p className="muted">{trial.move?.problems.length ? `The LRUs could not move to the draft as they are: ${trial.move.problems.join(' ')}` : 'No LRU is installed from this description.'}</p>}
          <p className="muted">Released revisions and installed LRUs stay as they are. You choose afterwards which LRUs move to the draft.</p>
        </>
      )}
      <Problems title="Nothing was changed" problems={failed} />
      {releasing && wait && <ReleaseHere view={view} revision={r} onCancel={() => { setReleasing(false); opener.current?.focus(); }} onReleased={(said) => { setReleasing(false); setReleased(said); line.current?.focus(); }} />}
      <div className="as-bar">
        <Editing><button type="button" className="btn primary" disabled={!trial?.project || outcome.state === 'pending'} onClick={apply}>{r.state === 'released' ? 'Make draft revision' : `Change draft ${r.label}`}</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        {missing && <span className="warn">{missing}</span>}
        {wait && file && <><span className="warn">Release {r.label} first</span><Editing><button ref={opener} type="button" className="btn" aria-expanded={releasing} onClick={() => setReleasing(!releasing)}>Release revision {r.label}</button></Editing></>}
        <span ref={line} tabIndex={-1} role="status" className={released ? 'ok' : 'sr-only'}>{released}</span>
      </div>
    </section>
  );
}
