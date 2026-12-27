import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { lostCoverage, sortCoverage, type CoverageFinding } from '../../../core/lostCoverage';
import { acceptWarning, signedBy, withdrawDecision } from '../../../core/dispositions';
import type { Design, Project } from '../../../core/model/types';
import { list, plural } from '../../../core/routing';
import { DESIGN_KEYS } from '../../../core/stored/validate';
import { isLarge, QUIET_MS } from '../../lib/analyst';
import { leaving } from '../../lib/openEdits';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { Withdraw } from '../governed/Withdraw';
import { Editing } from '../readOnly/Editing';
import { Panel } from '../ui';
import { AcceptForm } from './AcceptForm';

const FIRST = 10;

/** The findings between two versions. In a large project they come once nothing has changed for a moment, so that no edit waits for them. */
function useLost(before: Design, shown: Project): CoverageFinding[] | undefined {
  // A decision or a commit message is no other design, so the list stays as it is.
  const project = useMemo(() => shown, [shown.history, ...DESIGN_KEYS.map((k) => shown[k])]);
  const [waited, setWaited] = useState<Project>();
  const ready = !isLarge(project) || waited === project;
  useEffect(() => {
    if (ready) return undefined;
    const t = setTimeout(() => setWaited(project), QUIET_MS);
    return () => clearTimeout(t);
  }, [ready, project]);
  return useMemo(() => (ready ? lostCoverage(before, project, project.history) : undefined), [ready, before, project]);
}

interface Props {
  before: Design;
  /** What it is compared with, after "since": "r12", "baseline 2.3" */
  since: string;
  /** The later version. */
  project: Project;
  /** Where the decisions are only read: they are made at Baselines. */
  readOnly?: boolean;
  /** Says so too when nothing was lost. */
  always?: boolean;
}

/** What the later version no longer covers, with what somebody decided about it. The command line tool says the same with validate --since. */
export function LostCoverage({ before, since, project, readOnly, always }: Props) {
  const { project: current, update } = useProject();
  const found = useLost(before, project);
  const decisions = readOnly ? project.dispositions : current.dispositions;
  const sorted = useMemo(() => found && sortCoverage(found, decisions), [found, decisions]);
  const [accepting, setAccepting] = useState<string>();
  const [note, setNote] = useState('');
  if (!sorted) return always ? <Panel title="Lost coverage"><p className="muted" role="status">Comparing with {since}…</p></Panel> : null;
  const { open, accepted, stale, retired, mended } = sorted;
  if (!always && !found!.length) return null;
  const earlier = new Set(stale.map((x) => x.finding.id));
  const accept = (f: CoverageFinding, reason: string, reviewer: string) => {
    update((p) => acceptWarning(p, f, reason, reviewer, new Date().toISOString()));
    setAccepting(undefined);
    setNote(`Accepted with a reason: ${f.item}. Save to keep the decision.`);
  };
  const withdrawn = () => setNote('Decision withdrawn.');
  const line = (f: CoverageFinding) => (
    <>
      <strong>{f.item}</strong>: {f.text}{earlier.has(f.id) && ' It was accepted before, on other evidence.'}
      <div className="muted">{f.before} → {f.after}{f.lrus.length > 0 && <>. {f.lrus.length === 1 ? 'LRU' : 'LRUs'}: {list(f.lrus.map((x) => x.name))}</>}</div>
    </>
  );
  const openAt = (f: CoverageFinding) => { const [t] = f.targets; return <Go to={t.screen} param={t.param} target={t.target} aria-label={`${t.action}: ${f.item}, ${f.before} → ${f.after}`}>{t.action}</Go>; };
  const canAccept = (f: CoverageFinding) => (
    <>
      {openAt(f)}
      {!readOnly && accepting !== f.id && <Editing><button type="button" className="btn" aria-label={`Accept with a reason: ${f.item}, ${f.before} → ${f.after}`} onClick={() => leaving(() => setAccepting(f.id), 'accept')}>Accept with a reason</button></Editing>}
      {!readOnly && accepting === f.id && <div style={{ flexBasis: '100%' }}><AcceptForm finding={f} onAccept={(reason, reviewer) => accept(f, reason, reviewer)} onCancel={() => setAccepting(undefined)} /></div>}
    </>
  );
  return (
    <Panel title="Lost coverage" note={`Since ${since}: ${open.length ? `${open.length} open` : 'none open'}${accepted.length ? `, ${accepted.length} accepted` : ''}${retired.length ? `, ${retired.length} taken out` : ''}`}>
      <p role="status" className="secondary" style={{ fontSize: 13 }}>{note}</p>
      {open.length === 0 && <p style={{ fontSize: 13 }}>{accepted.length ? 'Every loss was accepted with a reason.' : retired.length ? 'Nothing was lost but what was taken out as a whole.' : `No limit, receiver, path or variable was lost since ${since}.`}</p>}
      <Items label="Lost coverage" items={open} text={line} act={canAccept} />
      <Group title="Accepted" items={accepted}>
        <Items
          label="Accepted losses" items={accepted.map((x) => x.finding)}
          text={(f) => { const d = accepted.find((x) => x.finding === f)!.decision; return <>{line(f)}<div className="muted">{d.reason} ({signedBy(d)})</div></>; }}
          act={(f) => <>{openAt(f)}{!readOnly && <Editing><Withdraw finding={f.id} item={f.item} text="Withdraw" label={`Withdraw the decision on ${f.item}, ${f.before} → ${f.after}`} onLocal={(id) => { update((p) => withdrawDecision(p, id)); withdrawn(); }} onTaken={withdrawn} /></Editing>}</>}
        />
      </Group>
      <Group title="Taken out" items={retired}><Items label="Taken out" items={retired} text={line} act={canAccept} /></Group>
      <Group title="Mended" items={mended}><Items label="Mended" items={mended} text={line} act={openAt} /></Group>
      {readOnly && open.length > 0 && <p style={{ fontSize: 13 }}>Accept a loss with a reason at <Go to="baselines" target={{ show: 'compare' }}>Baselines</Go>, where the same list is.</p>}
    </Panel>
  );
}

const Group = ({ title, items, children }: { title: string; items: unknown[]; children: ReactNode }) => (items.length ? <details style={{ marginTop: 8, fontSize: 13 }}><summary>{title} ({items.length})</summary>{children}</details> : null);

function Items({ label, items, text, act }: { label: string; items: CoverageFinding[]; text: (f: CoverageFinding) => ReactNode; act: (f: CoverageFinding) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <>
      <ul className="review-decisions" aria-label={label}>{(all ? items : items.slice(0, FIRST)).map((f) => <li key={f.id}><div>{text(f)}</div>{act(f)}</li>)}</ul>
      {!all && items.length > FIRST && <button type="button" className="btn" onClick={() => setAll(true)}>Show all {plural(items.length, 'entry', 'entries')}</button>}
    </>
  );
}
