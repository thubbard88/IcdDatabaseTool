import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { ApprovalsPanel } from '../components/ApprovalsPanel';
import { ComparedItems } from '../components/ComparedItems';
import { ImportSheets } from '../components/sheets/ImportSheets';
import { SheetPanel } from '../components/sheets/SheetPanel';
import { PrepareRelease } from '../components/prepareRelease/PrepareRelease';
import { NameField, useYourName } from '../components/YourName';
import { Hint } from '../components/Hint';
import { useArrival } from '../components/useArrival';
import { Columns, Page, PageHead, Panel } from '../components/ui';
import { HINTS } from '../lib/hints';
import { approvalsAt, NOT_VERIFIED } from '../lib/approvals';
import { baselineDesign, candidateOf, canWithdraw, exportProblem, labelProblem, pinCsv, pinFileName, release, releaseBlockers, withdrawRelease, type Candidate } from '../lib/baselines';
import { compareDesigns, pendingCount } from '../lib/changes';
import { checksOf } from '../lib/shared';
import { signedBy, sortFindings, tally } from '../lib/dispositions';
import { cleanName, NOT_RECORDED } from '../lib/people';
import { beginRelease, PREPARE_RELEASE } from '../lib/prepareReleaseSession';
import { blocksRelease } from '../lib/releaseRule';
import { Go } from '../lib/router';
import { list, plural } from '../lib/routing';
import { saveFile } from '../lib/saveFile';
import { IMPORT_SHEETS } from '../lib/sheets/session';
import { useProject } from '../model/store';
import { useUnapplied } from '../components/Unapplied';

/** Exports the design calls for that do not exist yet. */
const NOT_YET = [
  { title: 'ICD document', detail: 'PDF or Word' },
  { title: 'ARINC 429 labels', detail: 'CSV' },
];

export function Baselines(props: ScreenProps) {
  if (props.param === IMPORT_SHEETS) return <ImportSheets target={props.target} />;
  return props.param === PREPARE_RELEASE ? <PrepareRelease target={props.target} /> : <BaselinesScreen {...props} />;
}

function BaselinesScreen({ param, target }: ScreenProps) {
  const compare = useArrival<HTMLDivElement>(target, target?.show === 'compare');
  const { project, saved, update, dirty, opening, source } = useProject();
  const report = checksOf(project);
  const { errors, warnings, accepted, reopened } = useMemo(() => tally(sortFindings(report, project.dispositions)), [report, project.dispositions]);
  const pending = useMemo(() => pendingCount(project), [project]);
  const blockers = useMemo(() => releaseBlockers(project, saved), [project, saved]);
  const strict = blocksRelease(project, saved);
  const approvals = useMemo(() => approvalsAt(project), [project]);
  const [candidate, setCandidate] = useState<Candidate>();
  const [label, setLabel] = useState(project.nextRelease);
  const you = useYourName();
  useUnapplied('baseline', 'Release', !!candidate && (label !== project.nextRelease || (!you.known && you.typed !== '')));
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [exportLabel, setExportLabel] = useState(project.baselines[0]?.label ?? '');

  const open = () => {
    setCandidate(candidateOf(project));
    setLabel(project.nextRelease);
    setProblem('');
    setNotice('');
  };
  const confirm = () => {
    // Checked again here, against the project as it is now rather than as it was when the form was opened.
    const result = release(project, candidate!, label, cleanName(you.name), new Date().toISOString(), saved);
    if (result.error) return setProblem(result.error);
    update(() => result.project);
    you.remember();
    setCandidate(undefined);
    setExportLabel(label.trim());
    setNotice(`Released ${label.trim()} from ${candidate!.revision}. Save to store it.`);
  };

  // A link can name another baseline than the current one.
  const against = param ?? project.baseline;
  const lost = param !== undefined && !project.baselines.some((b) => b.label === param);
  const before = baselineDesign(project, against);
  const compared = useMemo(() => before && compareDesigns(before, project), [before, project]);
  const chosen = project.baselines.find((b) => b.label === exportLabel) ?? project.baselines[0];
  const cannotExport = useMemo(() => exportProblem(chosen), [chosen]);

  return (
    <Page>
      <PageHead title="Baselines and export" lede="A baseline is a frozen copy of the whole committed ICD. The files for other teams come from one, so everybody builds from the same revision. A spreadsheet can also hold the working copy.">
        <button type="button" className="btn primary" onClick={() => beginRelease(project, { opening, folder: source.folder }, { screen: 'baselines' })}>Prepare a release</button>
        <button type="button" className="btn" disabled={blockers.length > 0 || !!candidate} aria-describedby="release-reason" onClick={open}>Release {project.nextRelease}</button>
      </PageHead>
      <p role="status" className={notice ? 'ok' : 'sr-only'}>{notice}</p>

      <Columns
        main={
          <>
            <Panel
              title={`Release ${project.nextRelease}`}
              note={<span id="release-reason" className={blockers.length ? 'error' : 'ok'}>{blockers.length ? `Blocked by ${blockers.join(' and ')}` : 'Ready to release'}</span>}
            >
              {candidate && (
                <form
                  className="callout" aria-label="Release" style={{ marginBottom: 14 }}
                  onSubmit={(e) => { e.preventDefault(); confirm(); }}
                >
                  <p>This freezes revision <span className="mono">{candidate.revision}</span>, checksum <span className="mono">{candidate.checksum.slice(0, 12)}</span>. A released label cannot be changed or reused.</p>
                  {approvals.missing.length > 0 && !strict && <p className="warn" style={{ marginTop: 6 }}>Not approved for this content: {list(approvals.missing)}. You can still release. The release will say so.</p>}
                  <div className="row" style={{ alignItems: 'flex-end', marginTop: 10 }}>
                    <label className="field"><span>Label</span><input value={label} onChange={(e) => { setLabel(e.target.value); setProblem(''); }} /></label>
                    <NameField label="Released by" you={you} onEdit={() => setProblem('')} />
                    <button type="submit" className="btn primary">Confirm release</button>
                    <button type="button" className="btn" onClick={() => setCandidate(undefined)}>Cancel</button>
                  </div>
                  {(problem || labelProblem(project, label)) && <p className="error" role="alert" style={{ marginTop: 8 }}>{problem || labelProblem(project, label)}</p>}
                </form>
              )}
              <div style={{ overflowX: 'auto' }}>
                <table className="t" style={{ minWidth: 560 }}>
                  <thead>
                    <tr><th scope="col" style={{ width: '28%' }}>Step</th><th scope="col" style={{ width: '22%' }}>State</th><th scope="col">Detail</th></tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Commit changes</th>
                      <td>{pending > 0 ? <span className="warn">{pending} waiting</span> : <span className="ok">None waiting</span>}</td>
                      <td><Go to="changes">{pending > 0 ? `Review ${plural(pending, 'change')}` : 'Open changes'}</Go></td>
                    </tr>
                    <tr>
                      <th scope="row">Clear errors</th>
                      <td>{errors > 0 ? <span className="error">{errors} open</span> : <span className="ok">None open</span>}</td>
                      <td>
                        <Go to="checks">Open checks</Go>
                        {(warnings + accepted > 0 || report.unassessed.length > 0) && <div className="muted" style={{ fontSize: 13 }}>{plural(warnings, 'open warning')}{reopened > 0 ? `, ${reopened} of them reopened` : ''}, {accepted} accepted with a reason and {report.unassessed.length} not assessed. They do not block. The numbers and the accepted reasons are recorded in the release.</div>}
                      </td>
                    </tr>
                    {project.approvals.length > 0 && (
                      <tr>
                        <th scope="row">Get approvals</th>
                        <td>{approvals.missing.length ? <span className={strict ? 'error' : 'warn'}>{approvals.missing.length} missing</span> : <span className="ok">None missing</span>}</td>
                        <td>
                          {approvals.missing.length > 0 && <div>Not given for this content: {list(approvals.missing)}.</div>}
                          Recorded under Approvals, below. {strict ? 'This project blocks a release while one is missing.' : 'A missing one does not block, but the release says which were missing.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>

            <ApprovalsPanel />

            <div ref={compare} tabIndex={-1}>
            <Panel title={against ? `Compare · ${against} to working copy` : 'Compare with the working copy'} actions={param !== undefined && project.baseline && param !== project.baseline ? <Go to="baselines" target={{ show: 'compare' }}>Compare with {project.baseline}</Go> : undefined}>
              {lost ? <p className="callout warn" role="status">{param} is not a baseline in this project.</p> : !against ? <p className="muted">There is no baseline to compare with yet.</p> : !compared ? <p className="muted">The content of {against} was not recorded, so it cannot be compared.</p> : (
                <ComparedItems items={compared} />
              )}
            </Panel>
            </div>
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
                {project.baselines.map((b) => (
                  <div key={b.label}>
                    <dt>{b.label}</dt>
                    <dd>
                      <span className={b.state === 'Released' ? 'ok' : undefined}>{b.state}, {b.date?.slice(0, 10) ?? 'date not recorded'}</span>
                      {b.id && <div className="mono muted" style={{ overflowWrap: 'anywhere' }}>{b.id}</div>}
                      <div className="muted">Released by: {b.actor || NOT_RECORDED}</div>
                      {canWithdraw(project, saved, b) && (
                        <div><span className="warn">Not saved yet</span> <button type="button" className="btn" style={{ minHeight: 28, padding: '2px 10px' }} aria-label={`Withdraw release ${b.label}`} onClick={() => { update((p) => withdrawRelease(p, saved)); setNotice(`Withdrew release ${b.label}.`); }}>Withdraw</button></div>
                      )}
                      {b.validation && <div className="muted">{b.validation.errors} errors, {b.validation.warnings} {b.validation.accepted === undefined ? 'warnings' : `open warnings, ${b.validation.accepted} accepted`}, {b.validation.unassessed ?? 0} not assessed</div>}
                      {!!b.validation?.decisions?.length && (
                        <details>
                          <summary>Accepted warnings in {b.label}</summary>
                          <ul style={{ margin: 0, paddingLeft: 18, textAlign: 'left' }}>
                            {b.validation.decisions.map((d) => <li key={d.finding}><strong>{d.item}</strong>: {d.text} <span className="muted">{d.reason} ({signedBy(d)})</span></li>)}
                          </ul>
                        </details>
                      )}
                      {b.approvals?.given.map((a) => <div key={a.role} className="muted">{a.role}: {a.name} {NOT_VERIFIED}, {a.date.slice(0, 10)}</div>)}
                      {!!b.approvals?.missing.length && <div className="warn">Released without {list(b.approvals.missing)}</div>}
                      {!b.snapshot && <div className="muted">Content not kept</div>}
                    </dd>
                  </div>
                ))}
              </dl>
            </Panel>

            <Panel title="Export from a baseline">
              {project.baselines.length > 0 && (
                <label className="field" style={{ marginBottom: 12 }}>
                  <span>Baseline</span>
                  <select value={chosen?.label} onChange={(e) => setExportLabel(e.target.value)}>
                    {project.baselines.map((b) => <option key={b.label} value={b.label}>{b.label}</option>)}
                  </select>
                </label>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div>
                    <div style={{ fontWeight: 500 }}>Pin lists</div>
                    <div className="muted">CSV, every connector, for the harness team</div>
                    {cannotExport && <div className="warn" id="export-reason">{cannotExport}</div>}
                  </div>
                  <button type="button" className="btn" style={{ flex: 'none' }} disabled={!!cannotExport} aria-describedby={cannotExport ? 'export-reason' : undefined} aria-label="Export Pin lists"
                    onClick={() => saveFile(pinFileName(chosen!.label), pinCsv(chosen!))}>Export</button>
                </div>
                <p className="muted">Prepare a release writes all files of a new baseline to one folder: pin lists, requirements, the latency report, and the C and C++ headers that are ready.</p>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div><div style={{ fontWeight: 500 }}>CAN database</div><div className="muted">DBC, for one CAN bus at a time</div></div>
                  <Go to="buses">Export on Buses</Go>
                </div>
                {NOT_YET.map((e) => (
                  <div key={e.title} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <div><div style={{ fontWeight: 500 }}>{e.title}</div><div className="muted">{e.detail}</div></div>
                    <span className="muted" style={{ flex: 'none' }}>Not available yet</span>
                  </div>
                ))}
              </div>
            </Panel>
            <SheetPanel />
          </>
        }
      />
    </Page>
  );
}
