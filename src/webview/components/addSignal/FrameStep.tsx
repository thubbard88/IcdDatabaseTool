import { useState } from 'react';
import { messageIdOf, signalIdOf } from '../../lib/addSignal';
import { asksOrder, assignmentProblems, buildAssignment, fixedBytes, frameChoices, isBnr, newLayout, proposeField, RAW_LABEL, RAW_TYPES, sendsWords, sharedEffect, spareCodes, type Assignment } from '../../lib/addSignalFrames';
import { loadText } from '../../lib/addSignalReview';
import { leftOut, type RouteCheck } from '../../lib/addSignalRoutes';
import { busLoad } from '../../lib/busLoad';
import { addressWords } from '../../lib/protocols';
import { decodeRaw, rangeOfCodes, validCounts } from '../../lib/encoding';
import { conventionText, rangeText } from '../../lib/fieldDetails';
import { frameItems, isPlaced } from '../../lib/frameSelection';
import { position, usage } from '../../lib/layout';
import { busByName, list, messageById, signalById } from '../../lib/routing';
import type { CodeField } from '../../model/types';
import { PayloadMap } from '../frame/PayloadMap';
import { KeyValue, Panel } from '../ui';
import { Check, Pick, Text } from '../guided/fields';
import type { StepProps } from './SignalStep';
import '../frame/frame.css';

interface Props {
  draft: StepProps['draft'];
  edit: StepProps['edit'];
  check: RouteCheck;
}

export function FrameStep({ draft, edit, check }: Props) {
  const kept = leftOut(check, draft);
  return (
    <div className="as-main">
      {check.buses.map((bus) => draft.assignments[bus] && <BusAssignment key={bus} {...{ draft, edit, check }} a={draft.assignments[bus]} />)}
      {kept.length > 0 && <p className="callout">{messageById(check.project, messageIdOf(draft))?.name} is also sent on {list(kept.map((x) => x.bus))}. The signal is not added there, and nothing on {kept.length === 1 ? 'that bus' : 'those buses'} changes.</p>}
    </div>
  );
}

function BusAssignment({ draft, edit, check, a }: Props & { a: Assignment }) {
  const p = check.project;
  const bus = busByName(p, a.bus)!;
  const s = signalById(p, signalIdOf(draft))!;
  const [raw, setRaw] = useState('');
  const [item, setItem] = useState<string>();
  const set = (part: Partial<Assignment>) => edit((d) => ({ ...d, assignments: { ...d.assignments, [a.bus]: { ...a, ...part } } }));
  const propose = (frame?: string) => { const made = proposeField(p, draft, a.bus, frame, Object.values(draft.assignments).filter((x) => x !== a).map((x) => x.realizationId)); if (made) set(made); };
  const problems = assignmentProblems(p, draft, a);
  const text = (field: keyof Assignment & string, label: string, more: { hint?: string; numeric?: boolean; placeholder?: string; disabled?: boolean } = {}) =>
    <Text field={`${a.bus}-${field}`} label={label} value={String(a[field] ?? '')} onChange={(v) => set({ [field]: v })} problems={problems} {...more} />;
  const has = (...fields: (keyof Assignment)[]) => problems.some((x) => fields.some((f) => x.field === `${a.bus}-${f}`));
  const state = (bad: boolean, good: string) => (bad ? <span className="error">Needs attention</span> : good);

  const choices = frameChoices(p, messageIdOf(draft), a.bus, s);
  const built = buildAssignment(p, draft, a);
  const layout = built?.frame.layout;
  const words = sendsWords(bus);
  const id = addressWords(bus);
  const bnr = isBnr(bus, s);
  const unit = layout?.unit ?? newLayout(bus, 1, '', false).unit;
  const float = a.raw === 'float' || a.raw === 'double';
  const scaled = s.type === 'float' || s.type === 'uint';
  const code = built?.field.code as CodeField | undefined;
  const valid = code && validCounts(s, code);
  const items = layout ? frameItems(layout) : [];
  const mine = items.find((x) => isPlaced(x) && x.kind !== 'spare' && x.field === built?.field);
  const spare = built && spareCodes(s, a, built.field.len * (unit === 'byte' ? 8 : 1));
  const shared = sharedEffect(p, a);
  const before = busLoad(p, bus);
  const after = built && busLoad(built.project, bus);
  const example = raw.trim() ? Number(raw) : undefined;
  const convention = conventionText(bus, layout);
  const ident = bus.settings.find(([l]) => l === 'Identifier length')?.[1];
  const existing = a.newFrame ? undefined : choices.find((c) => c.id === a.frameId)?.frame;
  // A new frame in bits is Intel. A stored order is never changed here, only one that is missing is asked for.
  const open = existing?.layout ? asksOrder(bus, existing.layout) : asksOrder(bus, newLayout(bus, 1, '', false));

  return (
    <section aria-label={`Field on ${a.bus}`} className="as-body two">
      <div className="as-main">
        <Panel title={`${a.bus}, ${bus.protocol}`} note={a.newFrame ? 'New frame' : 'Existing frame'}>
          <div className="as-form">
            <Pick wide field={`${a.bus}-frameId`} label="Frame" value={a.newFrame ? '' : a.frameId} problems={problems} onChange={propose}>
              <option value="">New frame for this message</option>
              {choices.map((c) => <option key={c.id} value={c.id} disabled={!!c.blocked}>{c.label}{c.free !== undefined ? `, ${c.free} bits free` : c.blocked ? ', cannot be used' : ''}</option>)}
            </Pick>
            {id.isName ? text('label', words ? 'Label, octal' : id.title, { disabled: !a.newFrame })
              : text('address', `${id.title}${ident ? `, ${ident}` : ''}`, { disabled: !!existing?.address, placeholder: id.placeholder && `For example ${id.placeholder}` })}
            {text('rateHz', 'Transmit rate, Hz', { numeric: true })}
            {fixedBytes(bus) === undefined && text('payloadBytes', 'Payload, bytes', { numeric: true })}
          </div>
          {choices.filter((c) => c.blocked).map((c) => <p key={c.id} className="as-hint as-gap">{c.label}: {c.blocked}</p>)}
          <h3 style={{ margin: '18px 0 10px' }}>Field</h3>
          <div className="as-form">
            {s.type === 'bool' || bnr ? <div className="field"><span>Raw type</span><div className="readonly">{bnr ? 'BNR, two’s complement' : 'Boolean'}</div></div> : (
              <Pick field={`${a.bus}-raw`} label="Raw type" value={a.raw} problems={problems} onChange={(v) => set({ raw: v as Assignment['raw'] })}>
                {RAW_TYPES.filter((t) => s.type !== 'enum' || (t !== 'float' && t !== 'double')).map((t) => <option key={t} value={t}>{RAW_LABEL[t]}</option>)}
              </Pick>
            )}
            {!bnr && text('start', `First ${unit}`, { numeric: true, hint: words ? 'Counted from 0, so 10 is bit 11 of the word' : undefined })}
            {text('width', bnr ? 'Width with the sign, bits' : `Width, ${unit}s`, { numeric: true, hint: bnr ? 'Data ends at bit 28, the sign is bit 29' : undefined })}
            {scaled && text('scale', `Scale${s.unit ? `, ${s.unit}` : ''} per count`, { numeric: true })}
            {scaled && !bnr && text('offset', `Offset${s.unit ? `, ${s.unit}` : ''}`, { numeric: true })}
            {!float && !bnr && s.type !== 'bool' && text('invalid', 'Invalid codes', { hint: 'For example 255. Blank if none' })}
            {!float && !bnr && s.type !== 'bool' && text('reserved', 'Reserved codes', { hint: 'For example 251-254' })}
            {open && (
              <Pick field={`${a.bus}-byteOrder`} label="Byte order" value={a.byteOrder} problems={problems} onChange={(v) => set({ byteOrder: v as Assignment['byteOrder'] })} hint={a.newFrame ? undefined : 'Not recorded for this frame yet'}>
                <option value="">Not chosen</option>
                <option value="big">Big-endian{unit === 'bit' ? ', bit 0 highest in its byte' : ''}</option>
                <option value="little">Little-endian{unit === 'bit' ? ', bit 0 lowest in its byte' : ''}</option>
              </Pick>
            )}
          </div>
          <div className="row as-gap">
            {spare && !a.invalid.trim() && !a.reserved.trim() && (
              <button type="button" className="btn" onClick={() => set({ invalid: String(spare.to), reserved: spare.to > spare.from ? rangeOfCodes({ from: spare.from, to: spare.to - 1 }) : '' })}>
                Set {spare.to} as invalid{spare.to > spare.from ? ` and ${rangeOfCodes({ from: spare.from, to: spare.to - 1 })} as reserved` : ''}
              </button>
            )}
            <button type="button" className="btn" onClick={() => propose(a.newFrame ? '' : a.frameId)}>Propose again</button>
          </div>
          {shared && (
            <div className="callout warn as-gap">
              <p>This frame also carries {list(shared.signals)}. {shared.changes.join(' ')}</p>
              <Check field={`${a.bus}-accepted`} problems={problems} checked={a.accepted === shared.evidence} onChange={(on) => set({ accepted: on ? shared.evidence : undefined })}>I have reviewed this change to the shared frame</Check>
            </div>
          )}
        </Panel>
        <Panel title="Payload" note={built && layout ? `${s.name} at ${position(layout, built.field)}` : undefined}>
          {layout && layout.total > 0 && layout.total <= 4096 ? (
            <div className="frame"><PayloadMap layout={layout} items={items} selected={item ?? mine?.key} onSelect={(x) => setItem(x.key)} reversed={layout.reversed} label={`Payload of the frame on ${a.bus}`} /></div>
          ) : <p className="muted" style={{ fontSize: 13 }}>Complete the numbers above to see the payload.</p>}
          {convention && <p className="as-hint as-gap">{convention}.{unit === 'bit' && !words && a.newFrame ? ' New Motorola frames are not supported here.' : bnr ? ' Validity is sent in the status bits, 30 and 31, so no codes are set aside. BCD words are not supported here.' : ''}</p>}
          {valid && !float && !has('width', 'invalid', 'reserved') && <div className="as-counts as-gap"><span className="ok">Valid: {rangeOfCodes(valid)}</span>{a.reserved.trim() && <span>Reserved: {a.reserved.trim()}</span>}{a.invalid.trim() && <span className="warn">Invalid: {a.invalid.trim()}</span>}</div>}
          {code && !float && (
            <div className="row as-gap" style={{ alignItems: 'flex-end' }}>
              <label className="field"><span>Decode a raw count</span><input type="text" inputMode="numeric" value={raw} onChange={(e) => setRaw(e.target.value)} /></label>
              <output style={{ padding: '8px 0', fontSize: 13 }}>{example === undefined ? <span className="muted">Type a count to see its value.</span> : Number.isInteger(example) ? `${example} is ${decodeRaw(s, code, example).text}` : 'Enter a whole number.'}</output>
            </div>
          )}
        </Panel>
      </div>
      <aside className="as-side" aria-label={`Checks on ${a.bus}`}>
        <Panel title="Encoding checks" note={problems.length ? `${problems.length} to mend` : 'All pass'}>
          <KeyValue rows={[
            ['Needs', [rangeText(s), scaled && s.resolution && `steps of ${s.resolution}${s.unit ? ' ' + s.unit : ''}`].filter(Boolean).join(', ') || undefined],
            ['Value fits', state(!built || has('scale', 'width', 'raw', 'offset', 'invalid', 'reserved'), 'Yes')],
            [id.isName ? 'Label' : 'Address', state(has('address', 'label'), 'Free on this bus')],
            ['Position', state(!built || has('start', 'width'), 'Free')],
            ['Rate', state(has('rateHz'), s.onChange || s.rateHz === undefined ? `${a.rateHz} Hz` : `${a.rateHz} Hz, ${s.rateHz} Hz needed`)],
            ['Used', layout ? `${usage(layout).assigned} of ${layout.total} ${unit}s` : undefined],
            [`Load of ${a.bus}`, bus.bitRate && after ? `${loadText(before.pct)} to ${loadText(after.pct)}${bus.loadLimitPct ? `, limit ${bus.loadLimitPct}%` : ', no limit set'}` : undefined],
          ]} />
          {problems.length > 0 && <ul className="as-list as-gap error">{problems.map((x) => <li key={(x.field ?? '') + x.text}>{x.text}</li>)}</ul>}
        </Panel>
        <Panel title={a.newFrame ? 'A new frame' : 'An existing frame'}>
          <p style={{ fontSize: 13 }}>{!a.newFrame ? 'The signal goes into free space. No field in the frame is moved.' : choices.length ? 'The frames this message already has on the bus stay as they are, and keep the signals they carry.' : `This message has no frame on ${a.bus} yet. No other message is repacked.`}</p>
          <p className="as-hint as-gap">This is a proposal. Every value can be changed.</p>
        </Panel>
      </aside>
    </section>
  );
}
