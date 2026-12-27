import { useEffect, useMemo, useRef, useState } from 'react';
import { fixProblem, fixRequirementIds, formerIds, idCsv, idRows, isFixed, versionsBefore, type IdRow } from '../../../core/requirementIds';
import { Go } from '../../lib/router';
import { list, plural } from '../../../core/routing';
import { saveFile } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Panel, Stat } from '../ui';
import { UntilChecked } from '../UntilChecked';

/** The one change to requirement IDs that keep their meaning: what it does, the old and new IDs, and afterwards what each was called. */

const SHOWN = 100;
const FILE = 'requirement-ids-old-and-new.csv';

function Rows({ rows }: { rows: IdRow[] }) {
  return (
    <div className="scroll-x" style={{ maxHeight: 420, overflowY: 'auto' }} role="region" aria-label="Old and new IDs" tabIndex={0}>
      <table className="t" style={{ minWidth: 860 }}>
        <thead><tr><th scope="col" style={{ width: '20%' }}>Old ID</th><th scope="col" style={{ width: '25%' }}>New ID</th><th scope="col" style={{ width: '14%' }}>Change</th><th scope="col">Requirement</th></tr></thead>
        <tbody>
          {rows.slice(0, SHOWN).map((r) => (
            <tr key={`${r.when} ${r.was} ${r.now} ${r.requirement.about[0]}`}>
              <td><span className="mono">{r.was || '—'}</span></td><td><span className="mono">{r.now || '—'}</span></td><td>{r.change}</td><td>{r.requirement.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > SHOWN && <p className="muted" style={{ marginTop: 8 }}>The first {SHOWN} of {rows.length}. The CSV file has all of them.</p>}
    </div>
  );
}

function Review({ project, onApply, onClose }: { project: Project; onApply: () => void; onClose: () => void }) {
  const problem = fixProblem(project);
  const rows = useMemo(() => idRows(project), [project]);
  const heading = useRef<HTMLParagraphElement>(null);
  useEffect(() => heading.current?.focus(), []);
  // An old ID has a row of its own for each requirement it ever stood for.
  const [now] = versionsBefore(useMemo(() => fixRequirementIds(project), [project]));
  const own = rows.filter((r) => r.when === '' || r.when === now?.when);
  const other = rows.filter((r) => !own.includes(r));
  const count = (change: IdRow['change']) => own.filter((r) => r.change === change).length;
  const split = new Set(own.filter((r) => r.change === 'Split, one for each message').map((r) => r.was)).size;
  return (
    <Panel title="Change to IDs that keep their meaning">
      <p ref={heading} tabIndex={-1}>
        This happens once. Afterwards an ID always stands for the same requirement, or is gone. Adding, removing, renaming or reordering messages, LRUs and buses never gives it to another one.
      </p>
      <ul className="secondary" style={{ margin: '12px 0', paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
        <li>An ID now names all that its requirement is about: the signal, and the message, the frame and bus, or the LRU. For example, <span className="mono">HLR-0611-010</span> becomes <span className="mono">HLR-0611-M0142-010</span>, where M0142 is message ICD-MSG-0142.</li>
        <li>Where a signal is in several messages, what a receiver does with it becomes one requirement for each message.</li>
        <li>Requirement IDs entered by people do not change. Released baselines and earlier commits do not change, and their files stay the same.</li>
        <li>Find Object still finds a requirement by its old ID and shows the new one. No old ID is given to another requirement.</li>
        <li>Everyone on the project needs this version. An older one opens the project, but still shows and exports the old IDs.</li>
      </ul>
      {problem ? <p className="callout warn" role="status" style={{ marginBottom: 12 }}>{problem} <Go to="changes">Open Changes</Go></p> : (
        <>
          <div className="row" style={{ gap: 28, marginBottom: 12 }}>
            <Stat label="Stay the same" value={String(count('Same ID'))} />
            <Stat label="Get a new ID" value={String(count('New ID'))} />
            <Stat label="Split" value={String(split)} />
            {count('Added') > 0 && <Stat label="Added" value={String(count('Added'))} />}
          </div>
          {other.length > 0 && (
            <p className="callout warn" style={{ marginBottom: 12 }}>
              An earlier baseline used {plural(new Set(other.map((r) => r.was)).size, 'old ID')} for a requirement that has another ID now, or none. The CSV file has {other.length === 1 ? 'a row' : 'rows'} for that too. If your requirements database was filled from a baseline, go by the column old_id_used.
            </p>
          )}
          {own.some((r) => r.change !== 'Same ID') && <Rows rows={own.filter((r) => r.change !== 'Same ID')} />}
          <p className="muted" style={{ margin: '12px 0', fontSize: 13 }}>Use the file to update DOORS, test plans and other places that name these requirements. It can be exported after the change as well.</p>
        </>
      )}
      <div className="row">
        {!problem && <button type="button" className="btn primary" onClick={onApply}>Change the IDs</button>}
        {!problem && <UntilChecked><button type="button" className="btn" onClick={() => saveFile(FILE, idCsv(project, rows))}>Export old and new IDs as CSV</button></UntilChecked>}
        <button type="button" className="btn" onClick={onClose}>Not now</button>
      </div>
    </Panel>
  );
}

export function RequirementIds() {
  const { project, update } = useProject();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const fixed = isFixed(project);
  useEffect(() => { if (done && fixed) said.current?.focus(); }, [done, fixed]);
  if (!fixed) {
    if (open) {
      return <Review project={project} onClose={() => { setOpen(false); setTimeout(() => button.current?.focus()); }} onApply={() => { update(fixRequirementIds); setOpen(false); setDone(true); }} />;
    }
    return (
      <div className="callout warn row">
        <span style={{ flex: '1 1 320px' }}>The IDs of this project can come to stand for another requirement, because they are numbered by the order of messages. You can change them once to IDs that keep their meaning. Nothing changes until you do.</span>
        <button ref={button} type="button" className="btn" onClick={() => { setDone(false); setOpen(true); }}>Review the change</button>
      </div>
    );
  }
  const before = versionsBefore(project);
  if (!before.length) return null;
  return (
    <div className="callout row">
      <p ref={said} tabIndex={-1} role="status" style={{ flex: '1 1 320px', margin: 0 }}>
        {done ? 'The IDs are changed. Undo takes this back. Commit and save it so that everyone gets the same IDs.' : 'This project had other requirement IDs before. Find Object and the search below find a requirement by its old ID too.'}
      </p>
      <UntilChecked><button type="button" className="btn" onClick={() => saveFile(FILE, idCsv(project, idRows(project)))}>Export old and new IDs as CSV</button></UntilChecked>
    </div>
  );
}

/** What an ID that is not in use now is called today. Undefined where nothing is known of it. */
export function calledNow(p: Project, id: string, signalId?: string): { text: string; now?: string } | undefined {
  const [, number] = /^[HL]LR-(\d+)-./.exec(id) ?? [];
  const signal = signalId ?? (number && `ICD-SIG-${number}`);
  if (!signal || !p.signals.some((s) => s.id === signal)) return undefined;
  const found = formerIds(p, signal).filter((f) => f.was === id);
  if (!found.length) return undefined;
  return {
    text: found.map((f) => `${id} was used ${f.when}. ${f.now.length ? `It is called ${list(f.now.map((r) => r.id))} now.` : 'That requirement is not generated any more.'}`).join(' '),
    now: found.find((f) => f.now.length)?.now[0].id,
  };
}
