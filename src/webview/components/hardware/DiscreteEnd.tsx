import { useMemo, useState } from 'react';
import type { AnalogField } from '../../../core/analogEdit';
import { editDiscreteLinks } from '../../../core/designEdits';
import { EXAMPLES } from '../../../core/discreteEdit';
import { quantityOf, readLimit, RECEIVER, SOURCE } from '../../../core/discreteLevels';
import type { Say } from '../../../core/instances/hardwareWrite';
import { wireField, type Side } from '../../../core/instances/hardware';
import type { Discrete, DiscreteLink, Project } from '../../../core/model/types';
import { hereOf, type SharedField } from '../../lib/hardware/here';
import { leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import { FieldRow } from '../analog/FieldGroups';
import { Editing } from '../readOnly/Editing';
import { PartHead } from './PartHead';
import { useSetShared } from './useSetShared';
import './hardware.css';

const LEVEL = [['Ground', 'Ground'], ['Open', 'Open']] as const;
const STATES = [['activeState', 'activeState', 'Active when the wire is'], ['unpowered', 'unpoweredSource', 'Without power it is']] as const;
const wrongLimit = (label: string) => (v: unknown) => { const q = quantityOf(label); return q && typeof v === 'string' && readLimit(label, v) === undefined ? `Enter a ${q} with its unit, for example ${EXAMPLES[label]}.` : undefined; };

interface Row { key: string; field: AnalogField; value: unknown; shared: SharedField; check?: (v: unknown) => string | undefined; change: (value: unknown) => (p: Project, say: Say) => Project }

/** One end of a discrete link whose values are from the description of its LRU, each with a form of its own. */
export function DiscreteEnd({ link, side, shown }: { link: DiscreteLink; side: Side; /** Discrete.id, of the one that is chosen on it. */ shown?: string }) {
  const { project } = useProject();
  const setShared = useSetShared();
  const [open, setOpen] = useState<string>();
  const device = side === 'source' ? link.from : link.to;
  const here = useMemo(() => { const x = hereOf(project, { kind: 'discrete', bus: link.bus, side, device }); return x && { ...x, spot: { kind: 'discrete' as const, bus: link.bus, side, device, shown } }; }, [project, link.bus, side, device, shown]);
  if (!here) return null;
  const edit = (change: (l: DiscreteLink) => DiscreteLink) => (p: Project, say: Say) => editDiscreteLinks(p, (l) => (l.bus === link.bus ? change(l) : l), say);
  const fixed = here.part ? {} : { fixed: 'The description does not have this hardware, so its values cannot be changed. Checks says what to do.' };
  const labels = [...new Set([...link[side].map(([l]) => l), ...(side === 'source' ? SOURCE : RECEIVER).map(([l]) => l)])];
  const rows: Row[] = labels.map((label) => ({
    key: label, value: link[side].find(([l]) => l === label)?.[1] || undefined, shared: { here, keys: [label], label, ...fixed }, check: wrongLimit(label),
    field: { key: label, label, parts: [{ name: '', label, type: 'text' }] },
    change: (value) => edit((l) => {
      const has = l[side].some(([k]) => k === label);
      return { ...l, [side]: value === undefined ? l[side].filter(([k]) => k !== label) : has ? l[side].map((r) => (r[0] === label ? [label, String(value)] : r)) : [...l[side], [label, String(value)]] };
    }),
  }));
  if (side === 'source') for (const d of link.discretes) for (const [f, k, label] of STATES) {
    const field = d.fromWire && wireField(d.fromWire, f);
    // One that the wire does not state is of the discrete, and is in its form.
    if (!field || (here.fields.get(field)?.value ?? undefined) === undefined) continue;
    const text = link.discretes.length > 1 ? `${d.name}: ${label}` : label;
    rows.push({
      key: `${d.id}/${f}`, value: d[k], shared: { here, keys: [field], label: text },
      field: { key: `${d.id}/${f}`, label: text, required: true, parts: [{ name: '', label: text, type: 'choice', options: LEVEL }] },
      change: (value) => edit((l) => ({ ...l, discretes: l.discretes.map((x) => (x.id === d.id ? { ...x, [k]: value as Discrete['activeState'] } : x)) })),
    });
  }
  return (
    <>
      <PartHead here={here} label={`${link.bus} ${side === 'source' ? 'source' : 'receiver'}`} />
      <Editing><div className="an-fields">
        {rows.map((r) => (
          <FieldRow
            key={r.key} field={r.field} name={device} value={r.value} shared={r.shared} check={r.check}
            open={open === r.key} onOpen={(on) => (on ? leaving(() => setOpen(r.key), 'field') : setOpen(undefined))}
            onSet={(v, say) => say && setShared(r.shared, r.change(v), say)}
          />
        ))}
      </div></Editing>
    </>
  );
}
