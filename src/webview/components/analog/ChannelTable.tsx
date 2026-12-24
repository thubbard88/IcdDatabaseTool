import type { AnalogEnd, Project, Realization } from '../../model/types';
import { analogItems, conversionOf, unitOf, validSpan } from '../../lib/analog';
import { errorBudget } from '../../lib/analogBudget';
import { digits } from '../../lib/analogChecks';
import { fieldRef, receiverSide, type Side } from '../../lib/analogEdit';
import { channelsOf } from '../../lib/analogPolicy';
import { Go } from '../../lib/router';
import { signalById } from '../../lib/routing';
import { analogOf } from '../../lib/shared';
import { marginText, outcomeTone } from '../../lib/timing';
import { Status } from '../timing/Status';
import { NotStated } from './FieldGroups';

/** The channels of some realizations on analog links. With `onPick` a row selects its channel; without, it opens Analog I/O. What is not stated leads to its field. */
export function ChannelTable({ project: p, realizations, selected, onPick }: { project: Project; realizations: Realization[]; selected?: string; onPick?: (id: string, field?: string) => void }) {
  const paths = analogOf(p);
  const items = analogItems(p);
  return (
    <div className="scroll-x" tabIndex={0} role="region" aria-label="Analog channels">
      <table className="t" style={{ minWidth: 880 }}>
        <thead><tr><th scope="col">Signal</th><th scope="col">Source</th><th scope="col">Receivers</th><th scope="col">On the wire</th><th scope="col">Bits</th><th scope="col">One code</th><th scope="col">Worst error</th><th scope="col">Margin</th><th scope="col">Delay</th></tr></thead>
        <tbody>
          {realizations.flatMap((r) => channelsOf(p, r).map((c) => {
            const s = signalById(p, c.signalId);
            const unit = s?.unit ? ` ${s.unit}` : '';
            const span = validSpan(c, s);
            const path = paths.find((x) => x.channel.id === c.id);
            const all: { side: Side; e: AnalogEnd }[] = [{ side: 'source', e: c.source }, ...c.receivers.map((e) => ({ side: receiverSide(e.device), e }))];
            const sided = all.filter(({ e }) => e.kind === 'converter');
            const ends = sided.map(({ e }) => e);
            const open = (field: string, label: string) => (onPick ? <NotStated label={label} onClick={() => onPick(c.id, field)} />
              : <Go to="analog" param={r.bus} target={{ realization: r.id, channel: c.id, field }} aria-label={`Not stated: enter ${label}`} className="warn">Not stated</Go>);
            const noScaling = !c.scaling && open(fieldRef('channel', 'scaling'), 'the scaling');
            const bare = sided.find(({ e }) => !e.converter) ?? sided.find(({ e }) => !e.range);
            const noCode = noScaling || (bare && (bare.e.converter ? open(fieldRef(bare.side, 'range'), `the range of ${bare.e.device}`) : open(fieldRef(bare.side, 'converter'), `the bits of ${bare.e.device}`)));
            const steps = ends.map((e) => conversionOf(c, e)?.step).filter((n) => n !== undefined);
            const budgets = c.receivers.map((e) => errorBudget(c, e, s));
            const worst = budgets.reduce<(typeof budgets)[number] | undefined>((a, b) => (a && (a.worst.eng ?? 0) >= (b.worst.eng ?? 0) ? a : b), undefined);
            const name = s?.name ?? `${c.signalId}, which is not in the project`;
            return (
              <tr key={c.id} className={c.id === selected ? 'selected' : undefined}>
                <th scope="row">
                  {onPick ? <button type="button" className="an-pick" aria-pressed={c.id === selected} onClick={() => onPick(c.id)}>{name}</button> : <Go to="analog" param={r.bus} target={{ realization: r.id, channel: c.id }}>{name}</Go>}
                  <div className="mono muted" style={{ fontWeight: 400 }}>{c.id}{r.example ? ', example' : ''}</div>
                </th>
                <td>{c.source.device}</td>
                <td>{c.receivers.map((e) => e.device).join(', ') || <span className="warn">None</span>}</td>
                <td className="mono">{span ? `${digits(span.low)} to ${digits(span.high)} ${unitOf(c)}` : noScaling || <span className="warn">Not known</span>}</td>
                <td className="mono">{!ends.length ? 'None' : sided.map(({ side, e }, i) => <span key={side}>{i > 0 && ', '}{e.converter?.bits ?? open(fieldRef(side, 'converter'), `the bits of ${e.device}`)}</span>)}</td>
                <td className="mono">{!ends.length ? 'None' : steps.length ? `${digits(Math.max(...steps))}${unit}` : noCode || <span className="warn">Not known</span>}</td>
                <td className="mono">{worst?.worst.eng === undefined ? noScaling || <span className="warn">Not known</span> : <span className={{ pass: 'ok', over: 'warn', fails: 'error', incomplete: 'warn', 'no-limit': undefined }[worst.result]}>{digits(worst.worst.eng)}{unit}{worst.complete ? '' : ', known part'}</span>}</td>
                <td className="mono">{!path || path.limitMs === undefined ? 'No limit set' : <span className={outcomeTone(path)}>{marginText(path)}</span>}</td>
                <td>{path && items.some((i) => i.channel.id === c.id) ? <Status outcome={path} /> : 'Not checked'}</td>
              </tr>
            );
          }))}
        </tbody>
      </table>
    </div>
  );
}
