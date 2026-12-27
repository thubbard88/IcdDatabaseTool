import { useState } from 'react';
import { connectionsOf, pathsBetween } from '../../../core/connections';
import { reasonOf, verdictOf, type RowVerdict, type WireRow } from '../../../core/expected/compare';
import { differs, type Wire } from '../../../core/expected/shown';
import { deviceById, devicesWith, messageById } from '../../../core/lookup';
import { frameText } from '../../../core/receives';
import { Go, type ComeBack } from '../../lib/router';
import { list, plural } from '../../../core/routing';
import { messageText } from '../../../core/sources';
import type { Project } from '../../../core/model/types';
import './wire.css';

const LOOK: Record<RowVerdict, string> = { Match: 'ok', Compatible: 'ok', Mismatch: 'error', Unassessed: 'warn' };
const fieldOf = (x: WireRow) => [x.about, x.field === 'address' && x.label === 'Label' ? 'Label (octal)' : x.label].filter(Boolean).join(' · ');

/** "ADC-1 at A1 sends label 206 on A429-1 to Air data L of FCC-A at RX1." */
function pathText(p: Project, w: Wire): string {
  const id = w.sender.param;
  const to = `${w.input.name} of ${w.device}`;
  const r = p.realizations.find((x) => x.id === w.sender.target?.realization);
  if (!r) { const m = messageById(p, id); return `${m ? messageText(p, m) : id} is on no bus. What is described for ${w.bus} is compared with ${to}.`; }
  const sources = devicesWith(p, id, 'P');
  const reader = deviceById(p, w.device);
  const senders = connectionsOf(p, id).sent.find((x) => x.realization === r)?.senders ?? [];
  const ports = [...new Set((reader && pathsBetween(p, id, sources, reader).find((x) => x.realization === r)?.to)?.map((x) => x.name))];
  const from = senders.length ? [...new Set(senders.map((x) => `${x.device} at ${x.name}`))] : sources.map((x) => x.id);
  return `${list(from) || 'No LRU'} ${from.length > 1 ? 'send' : 'sends'} ${frameText(p, r).frames || 'it'} on ${r.bus} to ${to}${ports.length ? ` at ${list(ports)}` : ''}.`;
}

/** One path from a sender to a need: what is sent beside what is expected, a row for each field, with the verdict that Checks has. */
export function WireTable({ project, wire, what, back }: { project: Project; wire: Wire; what: string; back?: ComeBack }) {
  const [only, setOnly] = useState(true);
  const [chosen, choose] = useState(0);
  const paths = [wire, ...(wire.others ?? [])];
  if (!paths.some(differs)) return null;
  const w = paths[chosen] ?? wire;
  const shown = only ? w.rows.filter((x) => !x.same) : w.rows;
  const hidden = w.rows.length - shown.length;
  return (
    <div className="stack wire" style={{ gap: 6 }}>
      {paths.length > 1 && <label className="field"><span>Path</span><select value={chosen} aria-label={`Path: ${what}`} onChange={(e) => choose(Number(e.target.value))}>{paths.map((x, i) => <option key={i} value={i}>{x.bus}{differs(x) ? '' : ', nothing differs'}</option>)}</select></label>}
      <p className="muted">{pathText(project, w)}</p>
      <div className="row">
        <label className="row"><input type="checkbox" checked={only} aria-label={`Show differences only: ${what}`} onChange={(e) => setOnly(e.target.checked)} /> Show differences only</label>
        {only && <span className="muted" role="status">{plural(hidden, 'match', 'matches')} hidden</span>}
      </div>
      {shown.length > 0 && (
        <table className="t" role="table" aria-label={`${what}: sent and expected`}>
          <thead role="rowgroup"><tr role="row">{['Field', 'Sent', 'Expected', 'Verdict'].map((h) => <th key={h} scope="col" role="columnheader">{h}</th>)}</tr></thead>
          <tbody role="rowgroup">{shown.map((x, i) => {
            const verdict = verdictOf(x);
            const why = reasonOf(x);
            return (
              <tr key={i} role="row">
                <th scope="row" role="rowheader">{fieldOf(x)}</th>
                <td role="cell" data-label="Sent">{x.sent}</td>
                <td role="cell" data-label="Expected">{x.atLeast ? `at least ${x.expected}` : x.expected}</td>
                <td role="cell" data-label="Verdict"><span className={LOOK[verdict]}>{verdict}</span>{why && <div className="muted">{why}</div>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      )}
      <div className="row">
        <Go to={w.sender.screen} param={w.sender.param} target={w.sender.target} comeBack={back} aria-label={`Open the sender: ${what}`}>Open the sender</Go>
        <Go to={w.expected.screen} target={w.expected.target} comeBack={back} aria-label={`Open what is expected: ${what}`}>Open what is expected</Go>
      </div>
    </div>
  );
}
