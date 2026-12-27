import type { ReactNode } from 'react';
import { partOf, TERMS, type DelayPart } from '../../../core/delayModel';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { methodLabel } from '../../../core/sampling';
import { governs, loadOk, loadText, type Affected, type Comparison, type Side } from '../../../core/timingCandidate';
import { marginText, outcomeTone } from '../../../core/timing';
import { Go } from '../../lib/router';
import { Status } from './Status';

export const ms2 = (n: number) => `${n.toFixed(2)} ms`;

export function part(r: ReceiverDelay | undefined, key: DelayPart | 'bus'): ReactNode {
  if (!r) return 'No path';
  const v = partOf(r, key);
  if ('none' in v) return <span className={v.none === 'No limit' ? 'error' : 'warn'}>{v.none}</span>;
  return `${v.atLeast ? 'at least ' : ''}${ms2(v.worst)}`;
}

export function total(r: ReceiverDelay | undefined): ReactNode {
  if (!r) return 'No path';
  if (!r.knownMs) return <span className="error">No finite delay</span>;
  return r.worstMs === undefined ? <span className="warn">{ms2(r.knownMs.worst)} known part</span> : ms2(r.worstMs);
}

/** Two decimals here, since this table is where exact values are read. */
export function exactMargin(r: ReceiverDelay | undefined): ReactNode {
  if (!r) return 'No path';
  const m = r.marginMs;
  if (m === undefined || m === 0) return <span className={outcomeTone(r)}>{marginText(r)}</span>;
  return <span className={outcomeTone(r)}>{m < 0 ? '−' : '+'}{ms2(Math.abs(m))}{m < 0 ? ', over' : ''}{r.byEstimate ? ' by estimate' : ''}</span>;
}

/** The margin when there is an end-to-end limit, or else the delay. */
const outcome = (r: ReceiverDelay | undefined): ReactNode => (r && r.limitMs === undefined ? total(r) : r ? <>{exactMargin(r)} <span className="muted">margin</span></> : exactMargin(r));

const verdict = (ok: boolean | undefined, text: string) => <span className={ok === undefined ? 'secondary' : ok ? 'ok' : 'error'}>{ok === undefined ? '' : ok ? 'OK: ' : 'Fails: '}{text}</span>;

/** Exact slowest-case values, then the outcomes that a short delay says nothing about. */
export function CompareTable({ cmp }: { cmp: Pick<Comparison, 'current' | 'candidate'> }) {
  const row = (label: string, of: (s: Side) => ReactNode, className?: string) => (
    <tr key={label} className={className}><th scope="row">{label}</th><td>{of(cmp.current)}</td><td>{of(cmp.candidate)}</td></tr>
  );
  const limited = (cmp.current.result ?? cmp.candidate.result)?.limitMs !== undefined;
  return (
    <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label="Exact values">
      <table className="t tl-compare" style={{ minWidth: 520 }}>
        <caption className="sr-only">Slowest modelled delay, current and candidate</caption>
        <thead><tr><th scope="col">Slowest case</th><th scope="col">Current</th><th scope="col">Candidate</th></tr></thead>
        <tbody>
          {row(TERMS.specified.label, (s) => part(s.result, 'specified'))}
          {row('Bus access + transmission', (s) => part(s.result, 'bus'))}
          {row(TERMS.access.label, (s) => part(s.result, 'access'), 'sub')}
          {row(TERMS.frame.label, (s) => part(s.result, 'frame'), 'sub')}
          {row(TERMS.receive.label, (s) => part(s.result, 'receive'))}
          {row(TERMS.method.label, (s) => part(s.result, 'method'))}
          {row('Slowest modelled delay', (s) => total(s.result), 'total')}
          {limited && row('End-to-end limit', (s) => (s.result?.limitMs === undefined ? '' : ms2(s.result.limitMs)))}
          {limited && row(TERMS.margin.label, (s) => exactMargin(s.result), 'total')}
          {row('Status', (s) => s.result && <Status outcome={s.result} />)}
          {row('Governing constraint', (s) => (s.result ? governs(s.result) : 'No path'))}
          {row('Sampling method', (s) => s.result && methodLabel(s.result.sampling.choice))}
        </tbody>
        <thead><tr><th scope="col">Judged separately</th><th scope="col">Current</th><th scope="col">Candidate</th></tr></thead>
        <tbody>
          {row('Required rate', (s) => verdict(s.rate.ok, s.rate.text))}
          {row('Rate for the specified delay', (s) => verdict(s.pace.ok, s.pace.text))}
          {row('Route', (s) => verdict(s.route.ok, s.route.text))}
          {row('Bus load', (s) => verdict(loadOk(s), loadText(s)))}
        </tbody>
      </table>
    </div>
  );
}

/** Every receiver the candidate reaches, with what decides its result. */
export function AffectedTable({ rows, caption }: { rows: Affected[]; caption: string }) {
  return (
    <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table className="t" style={{ minWidth: 640 }}>
        <caption className="sr-only">{caption}</caption>
        <thead><tr><th scope="col">Path</th><th scope="col">Current</th><th scope="col">Candidate</th><th scope="col">Candidate governed by</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={Object.values(a.ref).join('|')}>
              <th scope="row"><Go to="signals" param={a.ref.signal}>{a.after.path.signal.name}</Go>{a.after.path.source !== undefined && ` from ${a.after.path.source}`} to {a.ref.receiver} <span className="muted">in {a.after.path.message.name} on {a.after.path.bus.name}</span></th>
              <td className="mono">{outcome(a.before)}</td>
              <td className="mono">{outcome(a.after)}</td>
              <td>{governs(a.after)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
