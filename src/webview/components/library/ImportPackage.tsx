import { useMemo, useRef, useState } from 'react';
import { projectWith } from '../../../core/editRecords';
import type { InstanceView } from '../../lib/instances/view';
import { moveAll } from '../../lib/library/affected';
import { aroundOf, importPackage, statesRequired, STOPS, type Row, type RowState } from '../../../core/library/import';
import { EXTENSION, LIMITS, readPackage, type LibraryPackage } from '../../../core/library/package';
import { plural } from '../../../core/routing';
import { instanceIds } from '../../../core/usedIds';
import { useOutcome } from '../../model/analysis';
import { useProject } from '../../model/store';
import { Findings } from '../instances/Findings';
import { useReviewBox } from '../instances/ReviewParts';
import { Problems } from '../instances/Revisions';
import { AffectedBy } from './AffectedBy';
import { PackageScope } from './PackageScope';
import '../guided/guided.css';
import '../instances/installation.css';
import '../narrowRows.css';
import { Editing } from '../readOnly/Editing';

const WORD: Record<RowState, string> = { new: 'New', same: 'No change', used: 'Already here', conflict: 'In conflict', missing: 'Missing', incompatible: 'Does not fit' };
const TONE: Record<RowState, string> = { new: 'ok', same: 'muted', used: 'secondary', conflict: 'error', missing: 'error', incompatible: 'error' };
const ORDER: RowState[] = ['missing', 'incompatible', 'conflict', 'used', 'new', 'same'];
/** Rows shown at once. What stops an import comes first. */
const MOST = 200;

/** Takes a supplier's interface from a file: what it would do, and then all of it as one edit. */
export function ImportPackage({ view, onDone, onCancel }: { view: InstanceView; /** The interface and its revision that came with the package. */ onDone: (id: string, revision: string, said: string) => void; onCancel: () => void }) {
  const { project } = useProject();
  const { design } = view;
  const input = useRef<HTMLInputElement>(null);
  const box = useReviewBox();
  const [file, setFile] = useState<{ name: string; pack?: LibraryPackage; problems: string[] }>();
  const [failed, setFailed] = useState<string[]>([]);
  const [asRequired, setAsRequired] = useState(false);
  const take = async (f: File) => {
    setFailed([]);
    setAsRequired(false);
    // Not even read when it is too large.
    if (f.size > LIMITS.bytes) { setFile({ name: f.name, problems: [`It is larger than ${LIMITS.bytes / 1024 / 1024} MB.`] }); return; }
    try { setFile({ name: f.name, ...readPackage(await f.text()) }); } catch (e) { setFile({ name: f.name, problems: [`It could not be read. ${e instanceof Error ? e.message : String(e)}`] }); }
  };
  const pack = file?.pack;
  const trial = useMemo(() => {
    if (!pack) return undefined;
    const done = importPackage(design, pack, aroundOf(project), instanceIds(project), { asRequired });
    return { ...done, project: done.problems.length ? undefined : projectWith(project, done.design), move: done.revision === undefined ? undefined : moveAll(done.design, done.revision) };
  }, [design, project, pack, asRequired]);
  const outcome = useOutcome(project, trial?.project);
  const added = trial?.rows.filter((r) => r.state === 'new' || r.state === 'used').length ?? 0;
  const name = pack && `${pack.package.name} ${pack.package.version}`;
  const apply = () => {
    if (!pack) return;
    let revision: string | undefined;
    const done = view.run((d, newId) => { const x = importPackage(d, pack, aroundOf(project), newId, { asRequired }); revision = x.revision; return x; });
    setFailed(done.problems);
    const owner = done.design.interfaces.find((x) => x.revisions.some((r) => r.id === revision));
    if (!done.problems.length && owner && revision) onDone(owner.id, revision, `Imported ${name}. No LRU uses it by that. Undo takes it back.`);
  };
  return (
    <section ref={box} tabIndex={-1} className="callout stack" aria-label="Import a library package" onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <h3>Import a library package</h3>
      <p>A description from another project or a supplier, with its messages, signals and LRU types. It needs no bus and no installed LRU, and makes neither. Nothing changes until you press Import.</p>
      <div className="row">
        <button type="button" className="btn" onClick={() => input.current?.click()}>{file ? 'Choose another file' : 'Choose a file'}</button>
        <span style={{ overflowWrap: 'anywhere' }}>{file ? file.name : `A file that ends in ${EXTENSION}`}</span>
        <input ref={input} type="file" accept=".json" hidden aria-label="Library package to import" onChange={(e) => { const f = e.target.files?.[0]; if (f) void take(f); e.target.value = ''; }} />
      </div>
      <Problems title={`${file?.name} cannot be imported`} problems={file?.problems ?? []} />
      {pack && trial && (
        <>
          <p><strong>{name}</strong> from {pack.package.supplier || 'a supplier without a name'}{pack.package.source && `, ${pack.package.source}`}. </p>
          <PackageScope pack={pack} />
          <p className="muted">The hash of the file fits its content (<span className="mono">{pack.hash.slice(0, 12)}</span>), so it is not damaged. That does not show who made it: the name of the supplier is what the file says. Take files only from where you trust.</p>
          <p role="status">{ORDER.flatMap((s) => { const n = trial.rows.filter((r) => r.state === s).length; return n ? [`${WORD[s]}: ${n}`] : []; }).join(' · ')}</p>
          {statesRequired(pack) && (
            <div>
              <Untaken rows={trial.rows} />
              {trial.rows.some((r) => r.kind === 'Signal' && r.state === 'new') && <label className="row"><input type="checkbox" checked={asRequired} onChange={(e) => setAsRequired(e.target.checked)} />Take them for new signals as what the aircraft requires</label>}
            </div>
          )}
          <Rows rows={trial.rows} />
          {trial.problems.length === 0 && (
            <>
              <Findings of={outcome} />
              {trial.move?.design ? <AffectedBy before={trial.design} after={trial.move.design} title={`If the ${plural(trial.move.devices.length, 'LRU')} on another revision moved to ${pack.package.version}`} />
                : <p className="muted">{trial.move?.problems.length ? `The LRUs on another revision could not move as they are: ${trial.move.problems.join(' ')}` : 'No LRU is on another revision of this description.'}</p>}
              <p className="muted">LRUs, wiring, released revisions and baselines stay as they are. Move LRUs to the new revision afterwards, one by one or together.</p>
            </>
          )}
        </>
      )}
      <Problems title="Nothing was imported" problems={failed} />
      <div className="as-bar">
        <Editing><button type="button" className="btn primary" disabled={!trial || trial.problems.length > 0 || !added || outcome.state === 'pending'} onClick={apply}>Import</button></Editing>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        {trial && trial.problems.length > 0 && <span className="error">{plural(trial.rows.filter((r) => STOPS.includes(r.state)).length, 'point')} to settle first</span>}
        {trial && !trial.problems.length && !added && <span className="muted">The project has all of it already.</span>}
      </div>
    </section>
  );
}

/** How many signals have a figure in the file that the project does not take, whatever the length of the table. */
function Untaken({ rows }: { rows: Row[] }) {
  const count = (x: Row['untaken']) => rows.filter((r) => r.untaken === x).length;
  const [fresh, kept] = [count('new'), count('kept')];
  if (!fresh && !kept) return null;
  return (
    <>
      <p>The package states a rate, resolution, accuracy or end-to-end limit for signals. That is what the supplier says, not what the aircraft requires.</p>
      {fresh > 0 && <p><strong>{plural(fresh, 'new signal')}: not taken.</strong> These figures stay only in the package file.</p>}
      {kept > 0 && <p><strong>{plural(kept, 'signal')} of the project: the file states something else.</strong> The project keeps what it has. See the rows below.</p>}
    </>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  // Those with a figure that is not taken come first among their like, as the table shows only so many.
  const sorted = ORDER.flatMap((s) => { const mine = rows.filter((r) => r.state === s); return [...mine.filter((r) => r.untaken), ...mine.filter((r) => !r.untaken)]; });
  return (
    <div className="nr">
      <table className="t" role="table" aria-label="What the package holds">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">State</th><th scope="col" role="columnheader">Name</th><th scope="col" role="columnheader">Kind</th><th scope="col" role="columnheader">In the project</th></tr></thead>
        <tbody role="rowgroup">
          {sorted.slice(0, MOST).map((r, i) => (
            <tr role="row" key={i}>
              <td role="cell" className={`nr-state ${TONE[r.state]}`}>{WORD[r.state]}</td>
              <th scope="row" role="rowheader" className="nr-name">{r.name}{r.text && <div className={STOPS.includes(r.state) ? undefined : 'muted'} style={{ fontWeight: 400, whiteSpace: 'normal' }}>{r.text}</div>}</th>
              <td role="cell">{r.kind === 'Package' ? '' : r.kind}</td>
              <td role="cell" className="mono" title={r.id}>{r.is ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > MOST && <p className="muted">And {sorted.length - MOST} more.</p>}
    </div>
  );
}
