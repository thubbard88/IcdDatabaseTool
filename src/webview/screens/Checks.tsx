import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { AcceptForm } from '../components/review/AcceptForm';
import { Decisions } from '../components/review/Decisions';
import { FindingList } from '../components/review/FindingList';
import { Inspector } from '../components/review/Inspector';
import '../components/review/review.css';
import { DeliveriesPanel } from '../components/review/DeliveriesPanel';
import { StudioTabs } from '../components/StudioTabs';
import { Chip, Columns, Page, PageHead, Panel } from '../components/ui';
import { assumptions, type Finding, type FindingTarget } from '../../core/checks';
import { acceptWarning, reportCsv, sortFindings, tally, withdrawDecision } from '../../core/dispositions';
import { commonTarget, messagesOf, nextAfter, outcomeOf, useReview, type Filter, type Outcome } from '../lib/review';
import { RowLeft } from '../components/ReturnBar';
import { Go, useCameFrom } from '../lib/router';
import { messageById, plural } from '../../core/routing';
import { saveFile } from '../lib/saveFile';
import type { Project } from '../../core/model/types';
import type { Analysis, Results } from '../lib/analyst';
import { checksOf } from '../../core/shared';
import { leaving } from '../lib/openEdits';
import { screenLabel } from '../../core/places';
import { AnalysisNote, useAnalysis } from '../model/analysis';
import { useProject } from '../model/store';
import { calledWithSource } from '../../core/sources';
import { UntilChecked } from '../components/UntilChecked';

const FILTERS: { value: Filter; label: string; noun: string }[] = [
  { value: 'all', label: 'All', noun: 'findings' }, { value: 'Error', label: 'Errors', noun: 'errors' },
  { value: 'Warning', label: 'Warnings', noun: 'warnings' }, { value: 'Info', label: 'Info', noun: 'notes' },
];

const element = (name: string) => [...document.querySelectorAll<HTMLElement>('[data-review]')].find((x) => x.dataset.review === name);

/** The report that leaves the workbench is of the project as it is, whatever is still shown. */
function reportNow(p: Project): string {
  const report = checksOf(p);
  return reportCsv(report, sortFindings(report, p.dispositions));
}

/** One sentence on what became of the finding that was followed. */
function outcomeText({ kind, finding, missing, caseFixed }: Outcome, item: string, label: string | undefined, listed: boolean): string {
  const gone = missing.map((m) => m.text).join(' ');
  if (kind === 'resolved') return `Resolved: the checks no longer find a problem with ${item}. ${gone}`.trim();
  if (kind === 'removed') return `${item} is no longer reported, because its record was removed. ${gone}`;
  if (kind === 'accepted') return `${item} is accepted with a reason, so it is not in the open list.`;
  const fixed = caseFixed ? ` ${label ?? 'The place you opened'} is no longer part of it.` : '';
  return `Looked at, still open: ${item}.${fixed}${gone ? ` ${gone}` : ''}${listed ? '' : ` The list is filtered and does not show it. It is ${finding!.level === 'Error' ? 'an error' : finding!.level === 'Warning' ? 'a warning' : 'a note'}.`}`;
}

const TITLE = { title: 'Checks', lede: 'Every rule, run across the whole project after each edit. Errors block a release; warnings need a fix or a written reason.' };

export function Checks(props: ScreenProps) {
  const { results, state } = useAnalysis();
  return results ? <Report {...props} results={results} state={state} /> : <Page><PageHead {...TITLE} /><AnalysisNote /></Page>;
}

function Report({ param, target, results, state }: ScreenProps & { results: Results; state: Analysis['state'] }) {
  const { project: current, update, opening } = useProject();
  // Findings name records of the version they were found in.
  const { project, report, deliveries: required } = results;
  const [review, change] = useReview();
  const sorted = useMemo(() => sortFindings(report, current.dispositions), [report, current.dispositions]);
  const total = tally(sorted);
  const earlier = useMemo(() => new Map(sorted.stale.map((x) => [x.finding.id, x.decision])), [sorted]);
  const [accepting, setAccepting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  /** Set when a followed link leads to a record that has gone. */
  const [outdated, setOutdated] = useState(false);

  // Another folder: what was said and asked about the last one no longer applies.
  const [seen, setSeen] = useState(opening);
  if (seen !== opening) {
    setSeen(opening);
    setAccepting(null);
    setNote('');
    setOutdated(false);
  }

  // The message in context: the one the list is narrowed to, else that of the selected finding, else the one last named.
  const { filter } = review;
  const picked = sorted.open.find((f) => f.id === review.selected);
  const pickedMessages = picked ? messagesOf(project, picked) : [];
  const messageId = review.narrowed || pickedMessages.length !== 1 ? review.message : pickedMessages[0];
  const message = messageId === undefined ? undefined : messageById(project, messageId);
  const narrowed = review.narrowed && !!message;
  const inScope = narrowed ? sorted.open.filter((f) => messagesOf(project, f).includes(message.id)) : sorted.open;
  const ofLevel = (fs: Finding[], l: Filter) => (l === 'all' ? fs : fs.filter((f) => f.level === l));
  const shown = ofLevel(inScope, filter);
  const selected = shown.find((f) => f.id === review.selected);
  const isReviewed = (f: Finding) => review.reviewed[f.id] === f.evidence;

  // Focus moves once the element is on the page.
  const focusOn = useRef<{ name: string; reveal: boolean } | undefined>(undefined);
  useEffect(() => {
    const want = focusOn.current;
    if (!want) return;
    focusOn.current = undefined;
    const el = element(want.name) ?? element('empty') ?? element('heading');
    el?.focus({ preventScroll: true });
    if (want.reveal) el?.scrollIntoView?.({ block: 'nearest' });
  });
  const focusRow = (id: string | undefined) => { focusOn.current = { name: id === undefined ? 'empty' : `row:${id}`, reveal: true }; };

  // Back from a repair: the finding can still be open and yet no longer among those the list shows.
  const [from, forgetFrom] = useCameFrom();
  const left = state === 'current' && !shown.some((f) => f.id === from) ? sorted.open.find((f) => f.id === from) : undefined;

  // Arriving: back from a finding, by whatever way, or by a link that names a message or a finding.
  const arrived = useRef<{ param?: string; target?: ScreenProps['target'] } | undefined>(undefined);
  useEffect(() => {
    // What became of a finding is said once, so it waits for the project as it is now.
    if (state !== 'current') return;
    if (arrived.current && arrived.current.param === param && arrived.current.target === target) return;
    arrived.current = { param, target };
    const { opened } = review;
    if (opened) {
      const outcome = outcomeOf(project, sorted, opened.finding, opened.place);
      const listed = shown.some((f) => f.id === opened.finding);
      const next = nextAfter(opened.order, opened.finding, shown.map((f) => f.id));
      const text = outcomeText(outcome, outcome.finding?.item ?? opened.item, opened.label, listed || from === opened.finding);
      const list = element('list');
      if (list) list.scrollTop = review.listY;
      window.scrollTo?.(0, review.pageY);
      setOutdated(outcome.missing.some((m) => m.deleted));
      if (outcome.kind === 'open') {
        setNote(text);
        change({ opened: undefined, selected: opened.finding, reviewed: { ...review.reviewed, [opened.finding]: outcome.finding!.evidence } });
        // The link itself, unless the list of places has changed under it.
        const same = review.focus !== undefined && !outcome.caseFixed && !outcome.missing.length && element(review.focus);
        focusOn.current = same ? { name: review.focus!, reveal: false } : { name: listed ? `row:${opened.finding}` : 'heading', reveal: true };
      } else {
        const after = shown.find((f) => f.id === next);
        setNote(`${text} ${after ? `Next open finding: ${after.item}.` : 'Nothing else is open in this list.'}`);
        change({ opened: undefined, selected: next });
        focusRow(next);
      }
      return;
    }
    if (param) {
      const known = !!messageById(project, param);
      change({ message: known ? param : undefined, narrowed: known });
      if (!known) setNote(`Message ${param} is not in the project. The whole project is shown.`);
    }
    if (target?.finding) {
      const found = sorted.open.find((f) => f.id === target.finding);
      if (found) {
        change({ selected: found.id });
        focusRow(found.id);
      } else setNote('The finding this link names is not open now.');
    }
  });

  const select = (id: string, focus: boolean) => {
    change({ selected: id });
    if (focus) focusRow(id);
  };
  const leave = (f: Finding, t: FindingTarget, key: string) => change({
    selected: f.id, focus: key, pageY: window.scrollY, listY: element('list')?.scrollTop ?? 0,
    opened: { finding: f.id, item: f.item, label: t.label, place: { screen: t.screen, param: t.param, target: t.target }, order: shown.map((x) => x.id) },
  });
  const accept = (f: Finding, reason: string, reviewer: string) => {
    // A decision is stored with the evidence it was made on, so that has to be the evidence there is now.
    const now = checksOf(current).findings.find((x) => x.id === f.id);
    setAccepting(null);
    if (now?.evidence !== f.evidence) return setNote(`Not accepted: ${f.item} changed since it was shown here. Look at it again.`);
    update((p) => acceptWarning(p, now, reason, reviewer, new Date().toISOString()));
    const ids = shown.map((x) => x.id);
    const next = nextAfter(ids, f.id, ids.filter((x) => x !== f.id));
    change({ selected: next });
    focusRow(next);
    setNote(`Accepted with a reason: ${f.item}. It no longer counts as an open warning. Save to keep the decision.`);
  };
  const withdraw = (id: string) => {
    update((p) => withdrawDecision(p, id));
    withdrawn(id);
  };
  const withdrawn = (id: string) => {
    const back = report.findings.find((f) => f.id === id);
    if (back) change({ selected: id });
    const hidden = back && ((filter !== 'all' && filter !== back.level) || (narrowed && !messagesOf(project, back).includes(message.id)));
    focusOn.current = { name: back ? `row:${id}` : 'heading', reveal: true };
    setNote(back ? `Decision withdrawn: ${back.item} is open${hidden ? ', but the filter hides it' : ''}.` : 'Decision removed.');
  };
  const recheck = () => {
    const now = tally(sortFindings(checksOf(current), current.dispositions));
    setOutdated(false);
    setNote(`Checked again: ${plural(now.errors, 'open error')} and ${plural(now.warnings, 'open warning')} in the whole project.`);
    focusOn.current = { name: selected ? `row:${selected.id}` : 'heading', reveal: true };
  };
  const show = (next: { filter?: Filter; narrowed?: boolean }) => {
    forgetFrom();
    change({ ...next, ...(next.narrowed ? { message: messageId } : {}) });
    setNote('');
    setOutdated(false);
  };
  /** From the empty state: the button goes away, so the first finding it brought up takes the focus. */
  const widen = (next: { filter?: Filter; narrowed?: boolean }, fs: Finding[]) => {
    show(next);
    focusRow(fs[0]?.id);
  };

  const noun = FILTERS.find((x) => x.value === filter)!.noun;
  const wider = ofLevel(sorted.open, filter);
  return (
    <Page>
      {message && (
        <StudioTabs
          active="checks" message={message}
          at={selected && messagesOf(project, selected).includes(message.id) ? { ...commonTarget(selected), finding: selected.id } : param === message.id ? { ...target, finding: undefined } : {}}
          onLeave={() => {
            // Coming back restores this list. No place is noted, since a tab is not one of the finding's own places.
            if (selected) change({ selected: selected.id, focus: undefined, pageY: window.scrollY, listY: element('list')?.scrollTop ?? 0, opened: { finding: selected.id, item: selected.item, order: shown.map((x) => x.id) } });
          }}
        />
      )}
      <PageHead {...TITLE}>
        <Go to="health">What has been verified</Go>
        <UntilChecked><button type="button" className="btn" disabled={state === 'failed'} onClick={() => saveFile('icd-checks-report.csv', reportNow(current))}>Export report</button></UntilChecked>
      </PageHead>
      <AnalysisNote />
      <dl className="review-counts" aria-label="Whole project">
        <div><dt>Open errors</dt><dd className={total.errors ? 'error' : 'ok'}>{total.errors}</dd></div>
        <div><dt>Open warnings{total.reopened > 0 ? `, ${total.reopened} reopened` : ''}</dt><dd className={total.warnings ? 'warn' : 'ok'}>{total.warnings}</dd></div>
        <div><dt>Accepted warnings</dt><dd>{total.accepted}</dd></div>
      </dl>
      <Columns
        main={
          <Panel title={<span data-review="heading" tabIndex={-1}>Open</span>} note={narrowed ? `Only ${calledWithSource(project, message)}. ${sorted.open.length - inScope.length} more elsewhere in the project.` : 'Whole project'}>
            <div className={`row${note || outdated ? ' callout' : ''}`} style={note || outdated ? { marginBottom: 10 } : undefined}>
              <p role="status">{note}</p>
              {outdated && <button type="button" className="btn" onClick={recheck}>Recheck</button>}
            </div>
            <div className="row" style={{ marginBottom: 10, gap: '8px 20px' }}>
              <div className="chips" role="group" aria-label="Filter findings">
                {FILTERS.map((x) => <Chip key={x.value} pressed={filter === x.value} onClick={() => show({ filter: x.value })}>{x.label} {ofLevel(inScope, x.value).length}</Chip>)}
              </div>
              <div className="chips" role="group" aria-label="Scope">
                <Chip pressed={!narrowed} onClick={() => show({ narrowed: false })}>Whole project</Chip>
                <Chip pressed={narrowed} disabled={!message} title={message ? undefined : 'Select a finding about one message to narrow the list to it'} onClick={() => show({ narrowed: true })}>{message ? `Only ${calledWithSource(project, message)}` : 'Only one message'}</Chip>
              </div>
            </div>
            {left && (
              <RowLeft
                why={filter !== 'all' && filter !== left.level
                  ? `${left.item} is ${left.level === 'Error' ? 'an error' : left.level === 'Warning' ? 'a warning' : 'a note'} now, and the list shows ${FILTERS.find((x) => x.value === filter)!.noun} only.`
                  : `${left.item} is not about ${message ? calledWithSource(project, message) : 'the message'}, which the list is narrowed to.`}
                onShow={() => { show({ filter: 'all', narrowed: false }); select(left.id, true); }}
              />
            )}
            {review.narrowed && !message && <p className="warn" style={{ marginBottom: 10 }}>The message this list was narrowed to is not in the project any more, so the whole project is shown.</p>}
            {shown.length > 0 ? (
              <FindingList
                project={current} shown={shown} selected={selected?.id} earlier={earlier} isReviewed={isReviewed} onSelect={select} onLeave={leave}
                onChoose={(f) => { change({ selected: f.id }); focusOn.current = { name: `target:${f.id}:0`, reveal: true }; }}
                accepting={accepting} onAccept={(id) => { if (id !== accepting) leaving(() => { change({ selected: id }); setAccepting(id); }, 'accept'); }}
                acceptForm={(f) => (
                  <AcceptForm
                    finding={f} onAccept={(reason, reviewer) => accept(f, reason, reviewer)}
                    onCancel={() => { setAccepting(null); focusOn.current = { name: `accept:${f.id}`, reveal: false }; }}
                  />
                )}
              />
            ) : (
              <div className="stack">
                <p data-review="empty" tabIndex={-1}>
                  {sorted.open.length === 0 ? 'No open findings in the whole project.' : `No open ${noun}${narrowed ? ` for ${calledWithSource(project, message)}` : ' in the project'}.`}
                  {sorted.open.length === 0 && report.unassessed.length > 0 && ` ${report.unassessed.length} could not be assessed and are listed below.`}
                </p>
                <div className="row">
                  {inScope.length > 0 && <button type="button" className="btn" onClick={() => widen({ filter: 'all' }, inScope)}>Show all levels ({inScope.length})</button>}
                  {narrowed && wider.length > 0 && <button type="button" className="btn" onClick={() => widen({ narrowed: false }, wider)}>Show {noun} in the whole project ({wider.length})</button>}
                  {narrowed && !wider.length && !inScope.length && sorted.open.length > 0 && <button type="button" className="btn" onClick={() => widen({ narrowed: false, filter: 'all' }, sorted.open)}>Show everything in the whole project ({sorted.open.length})</button>}
                </div>
              </div>
            )}
          </Panel>
        }
        aside={<Inspector project={current} finding={selected} earlier={selected && earlier.get(selected.id)} reviewed={!!selected && isReviewed(selected)} onLeave={leave} onDrop={withdraw} onTaken={withdrawn} />}
      />
      <Columns
        main={
          <>
            <Decisions sorted={sorted} onWithdraw={withdraw} onTaken={withdrawn} />
            {report.unassessed.length > 0 && (
              <Panel title="Unassessed or estimated" note={plural(report.unassessed.length, 'item')}>
                <p className="secondary" style={{ fontSize: 13, marginBottom: 8 }}>Neither passed nor failed: data is missing, or the figure is only an estimate.</p>
                <div style={{ overflowX: 'auto' }}>
                  <table className="t" aria-label="Unassessed or estimated" style={{ minWidth: 680 }}>
                    <thead><tr><th scope="col" style={{ width: '24%' }}>Item</th><th scope="col" style={{ width: '56%' }}>Why</th><th scope="col" style={{ width: '20%' }}>Complete in</th></tr></thead>
                    <tbody>
                      {report.unassessed.map((u, i) => (
                        <tr key={i}><th scope="row">{u.item}{u.record && <div className="mono muted" style={{ fontWeight: 400, fontSize: 12 }}>{u.record}</div>}</th><td>{u.text}</td><td><Go to={u.where} param={u.param} comeBack={{ label: 'Checks' }}>{screenLabel(u.where)}</Go></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
          </>
        }
        aside={
          <>
            <DeliveriesPanel project={current} deliveries={required} />
            <Panel title="Passing" actions={<span className="ok">{report.passing.length} rules</span>}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.5 }}>
                {report.passing.map((p) => <div key={p}>{p}</div>)}
              </div>
            </Panel>
            <Panel title="Assumptions">
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.5 }}>
                {assumptions(current).map((a) => <li key={a}>{a}</li>)}
                <li>Delay on a bus is a bound only where the priority of every frame is known. Elsewhere it is an estimate.</li>
              </ul>
            </Panel>
          </>
        }
      />
    </Page>
  );
}
