import type { ReactNode } from 'react';
import { errorBasis, errorText } from '../../../core/delayModel';
import { frameOf, isAnalog, onLru, onSignal, type Choice, type Link } from '../../../core/endToEndPath';
import type { ValueRow } from '../../../core/delivered';
import { describedTransmission, NOT_STATED, requiredFigure, sentFigure, specifiedFigure, specifiedSignalFigure, specifiedStep, type Figure, type SignalField } from '../../../core/origin';
import { delayText, marginText } from '../../../core/timing';
import { sharedFrame } from '../../../core/instances/values';
import { neededBy } from '../../../core/expected/limits';
import { isNumeric } from '../../../core/newSignal';
import { outcomeWords } from '../../../core/verdict';
import type { InstanceDesign } from '../../../core/instances/types';
import type { Project } from '../../../core/model/types';
import { SourcedValue } from '../instances/SourcedValue';
import { Mend } from './Mend';

interface Row { name: string; required?: Figure; specified: Figure[]; calculated?: string; result: ReactNode; links: Link[] }

const MARK: Record<ValueRow['verdict'], [string, string]> = { meets: ['✓', 'ok'], fails: ['✕', 'error'], unknown: ['?', 'warn'] };
const judged = (rows: ValueRow[], c: Choice): ReactNode => (!rows.length ? <span className="warn">? {c.route ? 'Not known: nothing on a bus carries it' : c.receiver ? 'Not delivered' : 'Not delivered: no LRU receives it'}</span>
  : rows.map((r) => <div key={r.label}><span className={MARK[r.verdict][1]} aria-hidden="true">{MARK[r.verdict][0]} </span>{r.text}</div>));
export const sentOf = (rows: ValueRow[]) => rows.map((r) => (r.label.includes(' at ') ? `${r.label.slice(r.label.indexOf(' at ') + 1)}: ` : '') + (r.sent ?? 'Not known')).join('; ') || undefined;

/** What the installed sender's description and settings say of its frame, by the words of origin.ts. */
function specifiedOf(design: InstanceDesign, c: Choice) {
  const frameId = frameOf(c);
  const r = design.realizations.find((x) => x.id === ((c.route ?? c.lost)?.realization.id ?? c.tx?.transmission));
  const f = r?.frames.find((x) => x.id === frameId);
  const bus = design.buses.find((b) => b.name === c.route?.bus.name || b.id === r?.bus);
  if (!r || !f) return { rate: [{ origin: 'Specified' } as Figure], step: { origin: 'Specified' } as Figure };
  const sent = sentFigure(design, r, f, 'rate', bus);
  return {
    // Set for this LRU: what its description says stands beside it.
    rate: sent.here ? [specifiedFigure(design, r, f, 'rate', bus), sent] : [sent],
    step: specifiedStep(c.signal, sharedFrame(design, r, f), describedTransmission(design, r)),
  };
}

function rowsOf(p: Project, design: InstanceDesign, c: Choice, values: ValueRow[]): Row[] {
  const s = c.signal;
  const of = (key: ValueRow['key']) => values.filter((r) => r.key === key);
  const specified = specifiedOf(design, c);
  // What this receiver needs by its own description stands in place of the figure of the aircraft.
  const needs = c.receiver ? neededBy(p, c.message.id, [c.receiver], s) : undefined;
  const required = (field: SignalField): Figure => {
    const own = field === 'rate' ? needs?.rateBy.length : field === 'resolution' ? needs?.stepBy.length : 0;
    const figure = requiredFigure(own ? needs!.signal : s, field);
    return own ? { ...figure, text: `${figure.text}, ${c.receiver}’s own` } : figure;
  };
  const change = (field: string) => onSignal(c, field);
  const sender = c.sender ? [onLru(p, c.sender)] : [];
  const none: Figure = { origin: 'Specified' };
  const result = c.route?.result;
  const rows: Row[] = [{ name: 'Rate', required: required('rate'), specified: specified.rate, calculated: sentOf(of('rate')), result: judged(of('rate'), c), links: [change('rateHz'), ...sender] }];
  if (isNumeric(s.type)) {
    rows.push(
      { name: 'Range', required: required('range'), specified: [none], calculated: sentOf(of('range')), result: judged(of('range'), c), links: [change('min')] },
      { name: 'Resolution', required: required('resolution'), specified: [specified.step], calculated: sentOf(of('resolution')), result: judged(of('resolution'), c), links: [change('resolution'), ...sender] },
    );
  } else {
    rows.push({ name: 'Values', specified: [none], calculated: sentOf(of('values')), result: judged(of('values'), c), links: [change('type')] });
  }
  rows.push({
    name: 'Delay', required: required('endToEnd'), specified: [specifiedSignalFigure(s, 'sourceDelay')], calculated: result && delayText(result),
    result: result ? <>{outcomeWords(result)}. Margin: {marginText(result)}</> : <span className="warn">? Unassessed</span>,
    links: [change('endToEndMs'), change('latencyMs')],
  });
  if (of('error').length) rows.push({ name: 'Rounding error', specified: [none], calculated: sentOf(of('error')), result: judged(of('error'), c), links: [change('accuracy')] });
  if (isNumeric(s.type) && result) {
    const basis = !isAnalog(result) ? errorBasis(result) : undefined;
    rows.push({
      name: 'Error from sampling', specified: [none], calculated: result.error && `At most ${Number(result.error.worst.toPrecision(3))} ${result.error.unit}`.trim(),
      result: result.error ? <>{basis && <div>{errorText(basis)}</div>}<div className="muted">Shown, not judged</div></> : <span className="warn">? {(!isAnalog(result) && result.errorGap?.text) || 'Not known'}</span>,
      links: [change('maxRate')],
    });
  }
  return rows;
}

/** A figure in the column that holds both kinds, so each says which it is: "50 Hz specified", "25 Hz set here". */
export const Said = ({ figure: f }: { figure: Figure }) => (f.text === undefined ? <span className="muted">{NOT_STATED}</span>
  : <><SourcedValue figure={f} />{!f.here && <span className="muted"> {f.origin.toLowerCase()}</span>}</>);

export function Characteristics({ project, design, choice, values }: { project: Project; design: InstanceDesign; choice: Choice; values: ValueRow[] }) {
  return (
    <div className="scroll-x" tabIndex={0} role="region" aria-label="Characteristics">
      <table className="t">
        <thead>
          <tr><th scope="col">Characteristic</th><th scope="col">Required</th><th scope="col">Specified or configured</th><th scope="col">Calculated for this path</th><th scope="col">Result</th><th scope="col">Where to change it</th></tr>
        </thead>
        <tbody>
          {rowsOf(project, design, choice, values).map((x) => (
            <tr key={x.name}>
              <th scope="row">{x.name}</th>
              <td>{x.required ? <SourcedValue figure={x.required} /> : <span className="muted">{NOT_STATED}</span>}</td>
              <td>{x.specified.map((f, i) => <div key={i}><Said figure={f} /></div>)}</td>
              <td>{x.calculated === undefined ? <span className="muted">Not known</span> : <SourcedValue figure={{ origin: 'Calculated', text: x.calculated }} />}</td>
              <td>{x.result}</td>
              <td>{x.links.map((link) => <div key={link.screen + (link.target?.field ?? link.param)}><Mend link={link} about={x.name} /></div>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
