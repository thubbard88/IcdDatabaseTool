import { useEffect, useMemo, useState } from 'react';
import type { CheckReport, Governed } from '../../../core/model/governed';
import { candidateOf } from '../../../core/baselines';
import { checkStanding, checkState, NAME_CHECKER, nameCheckerSql, reportDiffers, type CheckState } from '../../../core/governed';
import { evaluateRelease } from '../../../core/releaseEvaluation';
import { useProject } from '../../model/store';
import { Reasons } from '../policy/Reasons';
import { Panel } from '../ui';
import { ActButton, useActOff } from './Act';

const STATES: Record<CheckState['state'], [label: string, who: string]> = {
  passed: ['Passed', 'Who acts next: somebody with the right to release can release.'],
  failed: ['Failed', 'Who acts next: an account with the right to edit mends and commits. Then whoever looks after the checker runs it, or its timer does.'],
  old: ['Out of date', 'Who acts next: whoever looks after the checker. Its timer may run it already.'],
  'no right': ['The account has no right any more', 'Who acts next: a project manager.'],
  none: ['Not checked', 'Who acts next: whoever looks after the checker. Its timer may run it already.'],
  'never seen': ['The checker was never here', 'Who acts next: the administrator of the database, then a project manager.'],
};

/** How the second check stands that the release policy asks for. It follows the server by itself. */
export function SecondCheck({ g }: { g: Governed }) {
  const found = checkState(g);
  if (!found) return null;
  const [label, who] = STATES[found.state];
  return (
    <Panel title="Second check">
      <div className="stack" style={{ overflowWrap: 'anywhere' }}>
        <p role="status"><strong className={found.state === 'passed' ? 'ok' : 'warn'}>{label}.</strong> {found.text}</p>
        {found.mend && found.state !== 'never seen' && <p>{found.mend}</p>}
        <p className="muted" style={{ fontSize: 13 }}>{who}</p>
        {found.report !== undefined && <Report g={g} event={found.report} compare={found.state === 'passed' || found.state === 'failed'} />}
        <HowToName open={found.state === 'never seen'} />
      </div>
    </Panel>
  );
}

/** What an administrator does so that there is a checker. The workbench runs none of it. */
export function HowToName({ open }: { open?: boolean }) {
  const [account, setAccount] = useState('icd_check');
  return (
    <details open={open}>
      <summary>How a checker is named</summary>
      <div className="stack">
        <p style={{ fontSize: 13 }}>{NAME_CHECKER}</p>
        <label className="field" style={{ maxWidth: 260 }}><span>Account of the checker</span><input type="text" autoComplete="off" spellCheck={false} value={account} onChange={(e) => setAccount(e.target.value)} /></label>
        <label className="field">
          <span>Statement for the administrator</span>
          <textarea className="mono" rows={2} readOnly spellCheck={false} style={{ width: '100%' }} value={nameCheckerSql(account.trim(), true, 'Second check of releases')} onFocus={(e) => e.target.select()} />
        </label>
        <p className="muted" style={{ fontSize: 13 }}>Copy it, and run it in an SQL console as the administrator. With false in the place of true, the account is a checker no more.</p>
      </div>
    </details>
  );
}

/** The report of one check, asked for when somebody wants to read it. With `compare`, what the workbench finds else. */
export function Report({ g, event, compare }: { g: Governed; event: number; compare?: boolean }) {
  const { inquire } = useProject();
  const off = useActOff('read');
  const [shown, setShown] = useState(false);
  const [again, setAgain] = useState(0);
  const [got, setGot] = useState<{ report?: CheckReport; failed?: string }>({});
  useEffect(() => {
    if (!shown) return undefined;
    let wanted = true;
    setGot({});
    inquire({ about: 'report', event }).then(
      (report) => { if (wanted) setGot({ report }); },
      (e: Error) => { if (wanted) setGot({ failed: e.message }); },
    );
    return () => { wanted = false; };
  }, [shown, event, again, inquire]);
  return (
    <div className="stack">
      <div className="row">
        <ActButton why={shown ? undefined : off} expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide the report' : 'Show the report'}</ActButton>
        {shown && <ActButton why={off} onClick={() => setAgain(again + 1)}>Look again</ActButton>}
      </div>
      {shown && (got.failed !== undefined ? <p className="error" role="alert">{got.failed}</p> : !got.report ? <p className="muted" role="status">Asking…</p> : (
        <>
          {compare && <Differs g={g} report={got.report} />}
          <Reasons evaluation={got.report} />
        </>
      ))}
    </div>
  );
}

function Differs({ g, report }: { g: Governed; report: CheckReport }) {
  const { project, saved } = useProject();
  const found = useMemo(() => {
    // A report of another design says nothing about this one.
    if (report.candidate.checksum !== candidateOf(project).checksum) return undefined;
    return reportDiffers(evaluateRelease({ ...project, dispositions: saved.dispositions }, saved, undefined, { recheck: checkStanding(g) }), report);
  }, [project, saved, g, report]);
  if (!found) return null;
  const side = (title: string, reasons: CheckReport['reasons']) => reasons.length > 0 && (
    <>
      <p>{title}:</p>
      <ul className="as-list">{reasons.map((r) => <li key={r.key}><strong>{r.item}</strong>: {r.text}</li>)}</ul>
    </>
  );
  return (
    <div className="callout warn">
      <p>The workbench and the report do not say the same. The report counts. The versions of the workbench and of the checker may differ.</p>
      {side('The report finds this, and the workbench does not', found.checker)}
      {side('The workbench finds this, and the report does not', found.workbench)}
    </div>
  );
}
