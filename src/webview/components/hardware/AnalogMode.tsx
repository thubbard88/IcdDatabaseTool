import { useMemo, useState } from 'react';
import { receiverSide } from '../../../core/analogEdit';
import type { Part } from '../../../core/instances/hardware';
import type { InterfaceRevision } from '../../../core/instances/types';
import { definitionRevision } from '../../../core/instances/values';
import { isNumeric } from '../../../core/newSignal';
import { analogGroups, shownMode, withAnalogField } from '../../lib/hardware/part';
import type { InstanceView } from '../../lib/instances/view';
import { FieldGroups } from '../analog/FieldGroups';
import { Field } from '../descriptions/Field';
import '../analog/analog.css';

/** The figures of an analog end in one mode, in the same groups and forms as on the page of an analog channel. */
export function AnalogMode({ view, part: p, at, revision, connectors, problems, onChange }: {
  view: InstanceView; part: Extract<Part, { kind: 'analog' }>; at: number; revision: InterfaceRevision; connectors: { id: string; ref: string }[]; problems: Record<string, string>; onChange: (p: Part) => void;
}) {
  const { design: d } = view;
  const m = p.modes[at];
  const [open, setOpen] = useState<string>();
  /** Chosen before there is a scaling to hold it. */
  const [picked, setPicked] = useState('');
  const chosen = m.scaling?.signalId || picked;
  // Those that the description sends come first. A project can hold thousands.
  const signals = useMemo(() => {
    const sent = new Set(revision.outputs.flatMap((o) => definitionRevision(d, o.definition)?.signalIds ?? []));
    const of = d.signals.filter((s) => isNumeric(s.type));
    const options = (xs: typeof of) => xs.map((s) => <option key={s.id} value={s.id}>{s.name}{s.unit ? `, ${s.unit}` : ''}</option>);
    return <><optgroup label="It sends">{options(of.filter((s) => sent.has(s.id)))}</optgroup><optgroup label="Others">{options(of.filter((s) => !sent.has(s.id)))}</optgroup></>;
  }, [d, revision]);
  if (!p.side) return <p className="muted">Choose the port and what it is first.</p>;
  const put = (next: typeof m) => onChange({ ...p, modes: p.modes.map((x, i) => (i === at ? next : x)) });
  const unit = d.signals.find((s) => s.id === chosen)?.unit ?? '';
  const refOf = (id: string) => connectors.find((c) => c.id === id)?.ref ?? id;
  const idOf = (ref: string) => connectors.find((c) => c.ref === ref)?.id ?? ref;
  const node = shownMode(m, refOf);
  const wrong = Object.entries(problems).filter(([k]) => k.startsWith(`field.${at}.`) && k !== `field.${at}.signal`);
  return (
    <div>
      {p.side === 'source' && (
        <div className="hw-grid">
          <Field label="Signal of the scaling" problem={problems[`field.${at}.signal`]} hint={picked && !m.scaling ? 'Enter the scaling below too. Without it the signal is not kept.' : 'A scaling holds for one signal.'}>
            {(about) => <select {...about} value={chosen} onChange={(e) => { setPicked(e.target.value); if (m.scaling) put({ ...m, scaling: { ...m.scaling, signalId: e.target.value } }); }}><option value="">Not chosen</option>{signals}</select>}
          </Field>
        </div>
      )}
      <FieldGroups
        side={p.side === 'source' ? 'source' : receiverSide('description')} name={p.name || p.port} node={node} groups={analogGroups(p.side, m, connectors.map((c) => c.ref), unit)} closed={['Timing', 'Filter', 'Faults', 'Errors']}
        editing={{ open, onOpen: setOpen, onSet: (_side, key, value) => put(withAnalogField(m, key, value, idOf, chosen)) }}
      />
      {wrong.map(([k, text]) => <p key={k} className="error">{text}</p>)}
    </div>
  );
}
