import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import type { Disposition } from '../../core/model/types';
import { ApprovalsPanel } from '../components/ApprovalsPanel';
import { ComparedItems } from '../components/ComparedItems';
import { namesFrom } from '../../core/changeLines';
import { ImportSheets } from '../components/sheets/ImportSheets';
import { PrepareRelease } from '../components/prepareRelease/PrepareRelease';
import { NameField, useYourName } from '../components/YourName';
import { Files } from '../components/files/Files';
import { Hint } from '../components/Hint';
import { madeByAccount, markOf, missingRoles, PROTECTION, releaseBlocker, serverSays } from '../../core/governed';
import { Protection } from '../components/governed/Protection';
import { ActButton, useActOff, useSaid } from '../components/governed/Act';
import { Release } from '../components/governed/Release';
import { Report } from '../components/governed/SecondCheck';
import { LostCoverage } from '../components/review/LostCoverage';
import { useArrival } from '../components/useArrival';
import { Columns, Page, PageHead, Panel } from '../components/ui';
import '../components/narrowRows.css';
import { FILES } from '../lib/files';
import { HINTS } from '../lib/hints';
import { approvalsAt, NOT_VERIFIED } from '../../core/approvals';
import { baselineDesign, candidateOf, blockedText, checkedText, labelProblem, release, sameDesignText, type Candidate } from '../../core/baselines';
import { checksOf, comparedOf, pendingCount } from '../../core/shared';
import { OnDiagram } from '../components/blocks/compare/OnDiagram';
import { isAboutCoverage, signedBy, sortFindings, tally } from '../../core/dispositions';
import { cleanName, NOT_RECORDED } from '../../core/people';
import { beginRelease, PREPARE_RELEASE } from '../lib/prepareReleaseSession';
import { releaseNow } from '../../core/releaseNow';
import { hasPolicy } from '../../core/releasePolicy';
import { policyName } from '../lib/releasePolicy';
import { blocksRelease } from '../../core/releaseRule';
import { Go } from '../lib/router';
import { list, plural } from '../../core/routing';
import { IMPORT_SHEETS } from '../lib/sheets/session';
import { useProject } from '../model/store';
import { useUnapplied } from '../components/Unapplied';
import { UnsavedAccepted } from '../components/governed/UnsavedAccepted';
import { UntilChecked } from '../components/UntilChecked';
import { localDay } from '../../core/day';
import { useNoRelease, useReadOnly } from '../components/readOnly/Editing';

export function Baselines(props: ScreenProps) {
  const { governed } = useProject().source;
  if (governed && props.param === PROTECTION) return <Protection g={governed} />;
  if (props.param === FILES) return <Files />;
  if (props.param === IMPORT_SHEETS) return <ImportSheets target={props.target} />;
  return props.param === PREPARE_RELEASE ? <PrepareRelease target={props.target} /> : <BaselinesScreen {...props} />;
}

function BaselinesScreen({ param, target }: ScreenProps) {
  const readOnly = useReadOnly();
  const held = useNoRelease();
  const compare = useArrival<HTMLDivElement>(target, target?.show === 'compare');
  const { project, saved, settle, saving, dirty, opening, source } = useProject();
  const report = checksOf(project);
  // Where the project is governed, the server records in a release what is saved, and no more.
  const recorded = source.governed ? saved.dispositions : project.dispositions;
  const { errors, warnings, accepted, reopened } = useMemo(() => tally(sortFindings(report, recorded)), [report, recorded]);
  const pending = useMemo(() => pendingCount(project), [project]);
  const { governed } = source;
  const { blockers } = useMemo(() => releaseNow(project, saved, governed), [project, saved, governed]);
  // In the words of the server: the right, the approvals and the second check, one after the other.
  const barred = governed && releaseBlocker(governed);
  const off = useActOff();
  const [say, releasedLine] = useSaid();
  const strict = blocksRelease(project, saved);
  const approvals = useMemo(() => approvalsAt(project), [project]);
  const [candidate, setCandidate] = useState<Candidate>();
  const unchanged = useMemo(() => candidate && sameDesignText(governed ? { ...project, dispositions: recorded } : project), [candidate, project, recorded, !!governed]);
  const [label, setLabel] = useState(project.nextRelease);
  const you = useYourName();
  useUnapplied('baseline', 'Release', !!candidate && (label !== project.nextRelease || (!you.known && you.typed !== '')));
  const [problem, setProblem] = useState('');
  const [said, setNotice] = useState<{ text: string; id?: string }>();
  const [labelBox, opener, line] = [useRef<HTMLInputElement>(null), useRef<HTMLButtonElement>(null), useRef<HTMLParagraphElement>(null)];
  // The focus goes to the first field of the form. Closed without a release, the button that opened it has it again.
  const asked = useRef(false);
  useEffect(() => {
    if (candidate) labelBox.current?.focus();
    else if (asked.current && document.activeElement === document.body) opener.current?.focus();
    asked.current = !!candidate;
  }, [candidate]);
  useEffect(() => { if (said) line.current?.focus(); }, [said]);
  const notice = said && said.id === project.baselines[0]?.id ? said.text : '';

  const open = () => {
    setCandidate(candidateOf(project));
    setLabel(project.nextRelease);
    // A name that was typed and given up with the form does not come back.
    you.setTyped('');
    setProblem('');
    setNotice(undefined);
  };
  const confirm = () => {
    // Checked again here, against the project as it is now rather than as it was when the form was opened.
    const result = release(project, candidate!, label, cleanName(you.name), new Date().toISOString(), saved);
    if (result.error) return setProblem(result.error);
    setProblem('');
    // Before it is saved, or the editor asks for the name.
    you.remember();
    settle({
      act: 'release', seen: project, change: () => result.project,
      done: (how) => {
        if (!how.ok) return setProblem(how.why);
        setCandidate(undefined);
        setNotice({ text: `Released ${label.trim()} from ${candidate!.revision}, and saved.`, id: how.project.baselines[0].id });
      },
    });
  };

  // A link can name another baseline than the current one.
  const against = param ?? project.baseline;
  const lost = param !== undefined && !project.baselines.some((b) => b.label === param);
  const before = useMemo(() => baselineDesign(project, against), [project, against]);
  const compared = useMemo(() => before && comparedOf(before, project), [before, project]);

  return (
    <Page>
      <PageHead title="Baselines" lede="A baseline is a frozen copy of the whole committed ICD. The files for other teams come from one, so everybody builds from the same revision.">
        <Go to="baselines" param={FILES} className="btn">Import and export</Go>
        {(!readOnly || governed) && <button type="button" className="btn primary" onClick={() => beginRelease(project, { opening, folder: source.folder }, { screen: 'baselines' })}>Prepare a baseline release</button>}
        {governed && <ActButton why={off ?? barred ?? blockedText(blockers)} expanded={!!candidate} onClick={() => { if (!candidate) { say(''); open(); } }}>Release baseline {project.nextRelease}</ActButton>}
        {!readOnly && !governed && <button ref={opener} type="button" className="btn" disabled={blockers.length > 0 || !!candidate || !!held} title={held} aria-describedby="release-reason" onClick={open}>Release baseline {project.nextRelease}</button>}
      </PageHead>
      {governed ? releasedLine : <p ref={line} tabIndex={-1} role="status" className={notice ? 'ok' : 'sr-only'}>{notice}</p>}

      <Columns
        main={
          <>
            <Panel
              title={`Release baseline ${project.nextRelease}`}
              note={<span id="release-reason" className={!blockers.length && !barred ? 'ok' : blockers[0]?.kind === 'same' ? 'muted' : 'error'}>{blockedText(blockers) ?? barred ?? 'Ready to release'}</span>}
            >
              {candidate && governed && (
                <div style={{ marginBottom: 14 }}>
                  <Release
                    g={governed} candidate={candidate} unchanged={unchanged} why={barred ?? blockedText(blockers)}
                    onDone={(made) => { setCandidate(undefined); say(`Released ${made} from ${candidate.revision}.`); }} onCancel={() => setCandidate(undefined)}
                  />
                </div>
              )}
              {candidate && !readOnly && !governed && (
                <form
                  className="callout" aria-label="Release" style={{ marginBottom: 14 }}
                  onSubmit={(e) => { e.preventDefault(); confirm(); }}
                  onKeyDown={(e) => { if (e.key === 'Escape') setCandidate(undefined); }}
                >
                  <p>This freezes revision <span className="mono">{candidate.revision}</span>, checksum <span className="mono">{candidate.checksum.slice(0, 12)}</span>. Confirming saves the project at once, with every unsaved edit in it. A release cannot be undone, and its label cannot be changed or used again.</p>
                  {unchanged && <p className="warn" style={{ marginTop: 6 }}>{unchanged}</p>}
                  {approvals.missing.length > 0 && !strict && <p className="warn" style={{ marginTop: 6 }}>Not approved for this content: {list(approvals.missing)}. You can still release. The release will say so.</p>}
                  <div className="row" style={{ alignItems: 'flex-end', marginTop: 10 }}>
                    <label className="field"><span>Label</span><input ref={labelBox} value={label} onChange={(e) => { setLabel(e.target.value); setProblem(''); }} /></label>
                    <NameField label="Released by" you={you} onEdit={() => setProblem('')} />
                    <UntilChecked><button type="submit" className="btn primary" disabled={saving || !!held}>Confirm release</button></UntilChecked>
                    <button type="button" className="btn" onClick={() => setCandidate(undefined)}>Cancel</button>
                  </div>
                  {(problem || labelProblem(project, label)) && <p className="error" role="alert" style={{ marginTop: 8 }}>{problem || labelProblem(project, label)}</p>}
                </form>
              )}
              {held && !governed && <p className="warn" style={{ marginBottom: 10 }}>{readOnly ? `Nothing can be released here. ${readOnly}` : held}</p>}
              <div className="nr">
                <table className="t" role="table">
                  <thead role="rowgroup">
                    <tr role="row"><th scope="col" role="columnheader" style={{ width: '28%' }}>Step</th><th scope="col" role="columnheader" style={{ width: '22%' }}>State</th><th scope="col" role="columnheader">Detail</th></tr>
                  </thead>
                  <tbody role="rowgroup">
                    <tr role="row">
                      <th scope="row" role="rowheader" className="nr-name">Commit changes</th>
                      <td role="cell" className="nr-state">{pending > 0 ? <span className="warn">{pending} waiting</span> : <span className="ok">None waiting</span>}</td>
                      <td role="cell"><Go to="changes">{pending > 0 ? `Review ${plural(pending, 'change')}` : 'Open changes'}</Go></td>
                    </tr>
                    <tr role="row">
                      <th scope="row" role="rowheader" className="nr-name">Clear errors</th>
                      <td role="cell" className="nr-state">{errors > 0 ? <span className="error">{errors} open</span> : <span className="ok">None open</span>}</td>
                      <td role="cell">
                        <Go to="checks">Open checks</Go>
                        {(warnings + accepted > 0 || report.unassessed.length > 0) && <div className="muted" style={{ fontSize: 13 }}>{plural(warnings, 'open warning')}{reopened > 0 ? `, ${reopened} of them reopened` : ''}, {accepted} accepted with a reason and {report.unassessed.length} not assessed. {hasPolicy(project) ? 'The release policy says which of them block.' : 'They do not block.'} The numbers and the accepted reasons are recorded in the release.</div>}
                        {governed && <UnsavedAccepted project={project} saved={saved} />}
                      </td>
                    </tr>
                    {governed ? (
                      <tr role="row">
                        <th scope="row" role="rowheader" className="nr-name">Get approvals</th>
                        <td role="cell" className="nr-state">{missingRoles(governed).length ? <span className="error">{missingRoles(governed).length} missing</span> : <span className="ok">None missing</span>}</td>
                        <td role="cell">
                          {missingRoles(governed).length > 0 && <div>Not given for this content: {list(missingRoles(governed))}.</div>}
                          Given under Approvals, below. A release needs every approval.
                        </td>
                      </tr>
                    ) : project.approvals.length > 0 && (
                      <tr role="row">
                        <th scope="row" role="rowheader" className="nr-name">Get approvals</th>
                        <td role="cell" className="nr-state">{approvals.missing.length ? <span className={strict ? 'error' : 'warn'}>{approvals.missing.length} missing</span> : <span className="ok">None missing</span>}</td>
                        <td role="cell">
                          {approvals.missing.length > 0 && <div>Not given for this content: {list(approvals.missing)}.</div>}
                          Recorded under Approvals, below. {strict ? 'This project blocks a release while one is missing.' : 'A missing one does not block, but the release says which were missing.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>

            <ApprovalsPanel target={target} />

            <div ref={compare} tabIndex={-1}>
            <Panel title={against ? `Compare · ${against} to working copy` : 'Compare with the working copy'} actions={param !== undefined && project.baseline && param !== project.baseline ? <Go to="baselines" target={{ show: 'compare' }}>Compare with {project.baseline}</Go> : undefined}>
              {lost ? <p className="callout warn" role="status">{param} is not a baseline in this project.</p> : !against ? <p className="muted">There is no baseline to compare with yet.</p> : !compared ? <p className="muted">The content of {against} was not recorded, so it cannot be compared.</p> : (
                <>
                  <ComparedItems items={compared} nameOf={namesFrom(before!, project)} />
                  <OnDiagram project={project} before={before!} after={project} names={[against!, 'Working copy']} />
                </>
              )}
            </Panel>
            </div>
            {before && !lost && <LostCoverage key={against} always before={before} since={`baseline ${against}`} project={project} />}
          </>
        }
        aside={
          <>
            <Panel title="Baselines">
              <dl className="kv">
                <div>
                  <dt className="with-hint">Working copy<Hint of={HINTS.workingCopy} /></dt>
                  <dd>{pending > 0 ? <span className="warn">{plural(pending, 'uncommitted change')}</span> : 'No uncommitted changes'}{dirty ? <div className="warn">Not saved</div> : null}</dd>
                </div>
                {project.baselines.map((b, i) => (
                  <div key={b.label}>
                    <dt>{b.label}</dt>
                    <dd>
                      <span className={b.state === 'Released' ? 'ok' : undefined}>{b.state}, {b.date ? localDay(b.date) : 'date not recorded'}</span>
                      {b.id && <div className="mono muted" style={{ overflowWrap: 'anywhere' }}>{b.id}</div>}
                      <div className="muted">Released by: {b.actor || NOT_RECORDED}{source.governed && b.actor ? ` ${markOf(source.governed, 'releases', i)}` : ''}</div>
                      {b.validation && <div className="muted">Counted at the release: {b.validation.errors} errors, {b.validation.warnings} {b.validation.accepted === undefined ? 'warnings' : `open warnings, ${b.validation.accepted} accepted`}, {b.validation.unassessed ?? 0} not assessed</div>}
                      {b.policy && <div className="muted">Release policy: {policyName({ preset: b.policy.effective.preset, number: b.policy.number })}</div>}
                      {(b.policy || b.checked || (governed && madeByAccount(governed, 'releases', i))) && <div className="muted">{checkedText(b, governed && serverSays(governed, b))}</div>}
                      {governed && b.checked && serverSays(governed, b)?.check === b.checked.event && <Report g={governed} event={b.checked.event} by={b.checked} />}
                      {([['Accepted warnings', (d) => !isAboutCoverage(d.finding)], ['Accepted losses of coverage', (d) => isAboutCoverage(d.finding)]] as [string, (d: Disposition) => boolean][]).map(([title, which]) => {
                        const decisions = b.validation?.decisions?.filter(which);
                        return !!decisions?.length && (
                          <details key={title}>
                            <summary>{title} in {b.label}</summary>
                            <ul style={{ margin: 0, paddingLeft: 18, textAlign: 'left' }}>
                              {decisions.map((d) => <li key={d.finding}><strong>{d.item}</strong>: {d.text} <span className="muted">{d.reason} ({signedBy(d)})</span></li>)}
                            </ul>
                          </details>
                        );
                      })}
                      {b.approvals?.given.map((a) => <div key={a.role} className="muted">{a.role}: {a.name} {source.governed ? markOf(source.governed, 'releases', i) : NOT_VERIFIED}, {localDay(a.date)}</div>)}
                      {!!b.approvals?.missing.length && <div className="warn">Released without {list(b.approvals.missing)}</div>}
                      {!b.snapshot && <div className="muted">Content not kept</div>}
                    </dd>
                  </div>
                ))}
              </dl>
            </Panel>

          </>
        }
      />
    </Page>
  );
}
