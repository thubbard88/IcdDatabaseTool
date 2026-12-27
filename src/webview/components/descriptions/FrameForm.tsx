import { useRef, useState } from 'react';
import { RAW_LABEL, RAW_TYPES } from '../../lib/addSignalFrames';
import { enterFrame, frameEdit, motorolaStart, recounted, type FrameDraft, type FrameRow } from '../../lib/descriptions/frameEntry';
import { repack } from '../../lib/descriptions/repack';
import { frameItems } from '../../lib/frameSelection';
import { position } from '../../../core/layout';
import { trialIds } from '../../../core/instances/sharedEdit';
import { emptyForm, isNumeric, type Problems } from '../../../core/newSignal';
import { signalById } from '../../../core/routing';
import type { Frame } from '../../../core/model/types';
import { PayloadMap } from '../frame/PayloadMap';
import '../frame/frame.css';
import { EntryForm, firstMessage, type EntryAs, type EntryProps } from './EntryForm';
import type { MessagePick } from '../../lib/descriptions/entry';
import type { Place } from '../../../core/descriptions/waiting';
import type { InstanceView } from '../../lib/instances/view';
import { Field } from './Field';
import { unstatedText } from './Required';
import { SignalChoice } from './SignalChoice';
import { Editing } from '../readOnly/Editing';

type Keyed = FrameRow & { key: number };
type Typed = Omit<FrameDraft, 'rows'> & { rows: Keyed[] };
const emptyRow = (): Keyed => ({ key: Math.random(), signal: { id: '', form: emptyForm(), values: '' }, start: '', width: '', raw: '', scale: '', offset: '' });
/** The problems of one signal, under the names that its boxes use. */
const ofRow = (problems: Problems, i: number): Problems => Object.fromEntries(Object.entries(problems).flatMap(([k, v]) => (k.startsWith(`row${i}.`) ? [[k.slice(`row${i}.`.length), v]] : [])));

export type TypedFrame = Typed;
export const emptyFrame = (message: MessagePick, begin?: Partial<FrameDraft>): TypedFrame => {
  const { rows, ...copied } = begin ?? {};
  return { address: '', rate: '', bytes: '8', byteOrder: '', ...copied, message, rows: rows?.map((r) => ({ ...r, key: Math.random() })) ?? [emptyRow()] };
};

/** The boxes of one CAN or CAN FD frame and of the signals in it. It has no form of its own, so that any form can hold it. */
export function FrameFields({ view, place, value: x, onChange, problems, lay }: { view: InstanceView; place: Place; value: TypedFrame; onChange: (x: Partial<TypedFrame>) => void; problems: Problems; /** The frame for the picture, where it is not entered anew. */ lay?: (x: TypedFrame) => Frame | undefined }) {
  const { design: d, project } = view;
  const set = onChange;
  const big = x.byteOrder === 'big';
  const setRow = (i: number, change: Partial<FrameRow>) => set({ rows: x.rows.map((r, n) => (n === i ? { ...r, ...change } : r)) });
  /** Start bits that have no place in the order that was chosen, as they were. */
  const left = useRef(new Map<number, { start: string; in: Pick<FrameDraft, 'byteOrder' | 'numbering'> }>());
  /** The bits of a frame that exists stay where they are when they are counted in another way. What is typed for a new one stays as it is typed. */
  const recount = (change: Pick<Partial<FrameDraft>, 'byteOrder' | 'numbering'>) => {
    if (!lay) return set(change);
    const [was, to] = [{ byteOrder: x.byteOrder, numbering: x.numbering }, { byteOrder: x.byteOrder, numbering: x.numbering, ...change }];
    set({ ...change, rows: x.rows.map((r) => {
      const old = left.current.get(r.key);
      const type = (r.signal.id ? signalById(project, r.signal.id)?.type : undefined) ?? r.signal.form.type;
      const width = r.width.trim() || (type === 'bool' ? '1' : '');
      const start = !r.start.trim() && old ? recounted(old.in, to, { width, start: old.start }) : recounted(was, to, { width, start: r.start });
      if (start.trim()) left.current.delete(r.key);
      else if (r.start.trim()) left.current.set(r.key, { start: r.start, in: was });
      return { ...r, start };
    }) });
  };
  const layout = (lay ? lay(x) : enterFrame(project, d, place, x, trialIds()).frame)?.layout;
  return (
    <>
      <Editing><div className="entry-fields">
        <Field label="Frame ID" problem={problems.address}>{(about) => <input {...about} autoFocus className="mono" placeholder="0x18F" value={x.address} onChange={(e) => set({ address: e.target.value })} />}</Field>
        <Field label="Length (bytes)" problem={problems.bytes}>{(about) => <input {...about} inputMode="numeric" value={x.bytes} onChange={(e) => set({ bytes: e.target.value })} />}</Field>
        <Field label="Rate (Hz)" problem={problems.rate}>{(about) => <input {...about} inputMode="decimal" value={x.rate} onChange={(e) => set({ rate: e.target.value })} />}</Field>
        <Field label="Byte order" problem={problems.byteOrder}>
          {(about) => <select {...about} value={x.byteOrder || (x.orderOpen ? '' : 'little')} onChange={(e) => recount({ byteOrder: e.target.value as FrameDraft['byteOrder'] })}>{x.orderOpen && <option value="">Not stated</option>}<option value="little">Intel (little)</option><option value="big">Motorola (big)</option></select>}
        </Field>
        {big && (
          <Field label="Start bit counts">
            {(about) => <select {...about} value={x.numbering ?? 'dbc'} onChange={(e) => recount({ numbering: e.target.value as FrameDraft['numbering'] })}><option value="dbc">As in a DBC file (7 is the top bit of byte 0)</option><option value="top">From the top (0 is the top bit of byte 0)</option></select>}
          </Field>
        )}
      </div></Editing>
      {layout && layout.total > 0 && layout.total <= 4096 && <div className="frame"><PayloadMap layout={layout} items={frameItems(layout)} reversed={layout.reversed}
        label={`Payload of the frame: ${layout.fields.map((f) => `${f.name} ${position(layout, f)}`).join(', ')}`} /></div>}
      {x.rows.map((row, i) => {
        const own = ofRow(problems, i);
        const signal = row.signal.id ? signalById(project, row.signal.id) : undefined;
        const type = signal?.type ?? row.signal.form.type;
        return (
          <div key={row.key} className="entry-row">
            <SignalChoice place={place} message={x.message} legend={`Signal ${i + 1}`} view={view} wire={{
              at: `frame ${x.address.trim()}`, bits: row.start.trim() ? `from bit ${row.start.trim()}, ${row.width.trim() || (type === 'bool' ? '1' : 'no')} bits` : '',
              scale: isNumeric(type) ? row.scale.trim() || signal?.resolution || '' : '', offset: isNumeric(type) ? row.offset.trim() : '', rate: x.rate.trim(),
              other: [row.raw && RAW_LABEL[row.raw], big && 'big-endian'].filter(Boolean).join(', '),
            }} value={row.signal} problems={own} onChange={(signal) => setRow(i, { signal })} />
            {/* Apart from what the aircraft requires, which stands above it. */}
            <h4 className="entry-heading">Where the frame carries it</h4>
            <Editing><div className="entry-fields">
              <Field label={big ? 'Start bit (highest bit of the value)' : 'Start bit, from 0'} problem={own.start} hint={!row.start.trim() && left.current.has(row.key) ? `It was ${left.current.get(row.key)!.start}. These bits have no place in this byte order.` : motorolaStart(x, row.start) === row.start.trim() ? undefined : `Bit ${motorolaStart(x, row.start)} in the picture`}>{(about) => <input {...about} inputMode="numeric" value={row.start} onChange={(e) => setRow(i, { start: e.target.value })} />}</Field>
              <Field label="Length in bits" problem={own.width}>{(about) => <input {...about} inputMode="numeric" placeholder={type === 'bool' ? '1' : ''} value={row.width} onChange={(e) => setRow(i, { width: e.target.value })} />}</Field>
              <Field label="Raw value" problem={own.raw}>
                {(about) => <select {...about} value={row.raw} onChange={(e) => setRow(i, { raw: e.target.value as FrameRow['raw'] })}><option value="">By length and range</option>{RAW_TYPES.map((t) => <option key={t} value={t}>{RAW_LABEL[t]}</option>)}</select>}
              </Field>
              {isNumeric(type) && <>
                <Field label="Scale, per count" problem={own.scale}>{(about) => <input {...about} inputMode="decimal" placeholder={signal?.resolution ?? ''} value={row.scale} onChange={(e) => setRow(i, { scale: e.target.value })} />}</Field>
                <Field label="Offset" problem={own.offset}>{(about) => <input {...about} inputMode="decimal" placeholder="0" value={row.offset} onChange={(e) => setRow(i, { offset: e.target.value })} />}</Field>
              </>}
            </div>
            {x.rows.length > 1 && <div><button type="button" className="btn" onClick={() => set({ rows: x.rows.filter((r) => r !== row) })}>Remove signal {i + 1}</button></div>}</Editing>
          </div>
        );
      })}
      <Editing><div><button type="button" className="btn" onClick={() => set({ rows: [...x.rows, emptyRow()] })}>Add another signal to this frame</button></div></Editing>
    </>
  );
}

/** One CAN or CAN FD frame on a port: its ID, length and rate, the signals in its payload, and the message it belongs to. */
export function FrameForm(props: EntryProps & { as?: EntryAs<TypedFrame> }) {
  const { view, place, as, edits } = props;
  const { project } = view;
  const [x, setX] = useState<Typed>(() => emptyFrame(firstMessage(props), { ...props.keep?.frame, ...props.copy?.frame }));
  const set = (change: Partial<Typed>) => setX((y) => ({ ...y, ...change }));
  // Keys of rows are no part of what is typed.
  const typed = { ...x, rows: x.rows.map(({ key: _key, ...r }) => r) };
  const enter = as?.enter;
  return (
    <EntryForm
      {...props} title={as?.title ?? `Add a frame on ${place.port.id}`} note={as?.note ?? `${place.port.protocol}. Start from the frame, as the specification lists it.`} save={as?.save}
      about="frame" what={`frame ${x.address.trim()}`} typed={typed} pick={x.message} onPick={(message) => set({ message })}
      check={(design, newId) => (enter ? enter(design, newId, x) : enterFrame(project, design, place, x, newId))}
      edit={() => (enter ? (design, newId) => enter(design, newId, x).result : frameEdit(project, place, x))}
      keep={{ frame: { rate: x.rate, bytes: x.bytes, byteOrder: x.byteOrder, numbering: x.numbering } }}
      footnote={unstatedText(x.rows.flatMap((r) => (r.signal.id ? [] : [r.signal.form])))}
    >
      {(problems) => <FrameFields view={view} place={place} value={x} onChange={set} problems={problems} lay={edits && ((y) => repack(project, view.design, edits, { frame: y }, trialIds()).frame)} />}
    </EntryForm>
  );
}
