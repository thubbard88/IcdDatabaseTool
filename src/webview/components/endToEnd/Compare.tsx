import { useMemo, type ReactNode } from 'react';
import { comparedOf, type Compared } from '../../../core/endToEndCompare';
import { busOf, frameText, portOf, targetOf, txPorts, type Choice } from '../../../core/endToEndPath';
import { requiredFigure } from '../../../core/origin';
import { Go } from '../../lib/router';
import { delayText, marginText } from '../../../core/timing';
import { VERDICT } from '../../../core/verdict';
import type { Project, Signal } from '../../../core/model/types';
import { Why } from '../installed/Why';
import { Panel } from '../ui';
import { sentOf } from './Characteristics';
import { Mend } from './Mend';
import './compare.css';

const HEADS = ['From', 'Ports', 'Bus', 'Identifier', 'Rate', 'Resolution', 'Slowest delay', 'Limit', 'Margin', 'Evidence', 'Result'];
const MARK = { meets: ['✓', 'ok'], fails: ['✕', 'error'], unknown: ['?', 'warn'] } as const;
const unknown = <span className="muted">Not known</span>;

/** The rate or resolution this path is sent with, and how it stands against what is required. */
function sent(row: Compared, key: 'rate' | 'resolution'): ReactNode {
  const rows = row.values.filter((x) => x.key === key);
  const text = sentOf(rows);
  if (text === undefined) return unknown;
  const worst = rows.find((x) => x.verdict === 'fails') ?? rows.find((x) => x.verdict === 'unknown') ?? rows[0];
  const [icon, tone] = MARK[worst.verdict];
  return <><span className={tone} aria-hidden="true">{icon} </span>{text}<span className="sr-only">, {worst.text}</span></>;
}

/** "A429-TX1 → RX2": where it leaves the sender and where it arrives. */
function ports(p: Project, c: Choice): ReactNode {
  const [from, to] = [txPorts(p, c), portOf(c)];
  return from || to ? `${from || 'Not known'} → ${to ?? 'Not known'}` : unknown;
}

export function Compare({ project, receiver, signal, shown }: { project: Project; receiver: string; signal: Signal; /** Choice.key of the path the page shows. */ shown: string }) {
  const rows = useMemo(() => comparedOf(project, receiver, signal), [project, receiver, signal]);
  if (!rows.length) return null;
  const limit = requiredFigure(signal, 'endToEnd').text;
  return (
    <Panel title={`Compare paths to ${receiver}`}>
      <p className="muted e2e-cmp-says">Each path that brings {signal.name} to {receiver}, or should. Open one to see the whole of it on this page. None is ranked or chosen.</p>
      <div className="e2e-cmp">
        <table className="t" role="table" aria-label={`Paths of ${signal.name} to ${receiver}`}>
          <thead role="rowgroup"><tr role="row">{HEADS.map((h) => <th key={h} scope="col" role="columnheader">{h}</th>)}</tr></thead>
          {rows.map((row) => {
            const c = row.choice;
            const result = c.route?.result;
            const from = c.sender ?? 'No sender';
            const what = `${from}${busOf(c) ? ` on ${busOf(c)}` : ''}${portOf(c) ? ` at ${portOf(c)}` : ''}`;
            const why = row.reasons.length > 0 || row.missing.length > 0;
            const cell = (label: string, value: ReactNode) => <td role="cell" data-label={label}>{value}</td>;
            return (
              <tbody key={c.key} role="rowgroup">
                  <tr role="row" className={c.key === shown ? 'selected' : undefined}>
                    <th scope="row" role="rowheader">
                      <Go to="endtoend" param={receiver} target={targetOf(c)} aria-label={`Open the path from ${what}`} aria-current={c.key === shown ? 'true' : undefined}>{from}</Go>
                      <div className="muted">{c.message.name}</div>
                      {c.lost && <div className="warn">Not delivered</div>}
                      {c.key === shown && <div className="muted">Shown on this page</div>}
                    </th>
                    {cell('Ports', ports(project, c))}
                    {cell('Bus', busOf(c) ?? <span className="warn">No bus</span>)}
                    {cell('Identifier', frameText(project, c) || unknown)}
                    {cell('Rate', sent(row, 'rate'))}
                    {cell('Resolution', sent(row, 'resolution'))}
                    {cell('Slowest delay', result ? delayText(result) : unknown)}
                    {cell('Limit', limit ?? <span className="muted">Not set</span>)}
                    {cell('Margin', result ? marginText(result) : unknown)}
                    {cell('Evidence', <span className={row.evidence === 'Calculated' ? undefined : 'warn'}>{row.evidence}</span>)}
                    {cell('Result', <span className={`badge ${VERDICT[row.verdict].tone}`}><span aria-hidden="true">{VERDICT[row.verdict].icon} </span>{row.verdict}</span>)}
                  </tr>
                  {why && (
                    <tr role="row">
                      <td role="cell" colSpan={HEADS.length} className="e2e-cmp-why">
                        {row.reasons.length > 0 && <Why project={project} lru={receiver} reasons={row.reasons} bus={busOf(c)} what={`the path from ${what}`} back={{ label: 'End to end' }} />}
                        {row.missing.map((m) => <div key={m.text}>{m.text.replace(/\.$/, '')}. <Mend link={m.link} about={`${m.text}, ${what}`} /></div>)}
                      </td>
                    </tr>
                  )}
              </tbody>
            );
          })}
        </table>
      </div>
    </Panel>
  );
}
