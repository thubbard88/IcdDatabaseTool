import { useState } from 'react';
import { RAW_LABEL, RAW_TYPES } from '../../lib/addSignalFrames';
import { asksByteOrder, enterFrame, frameEdit, type FrameDraft, type FrameRow } from '../../lib/descriptions/frameEntry';
import { frameItems } from '../../lib/frameSelection';
import { position } from '../../lib/layout';
import { trialIds } from '../../lib/instances/sharedEdit';
import { emptyForm, isNumeric, type Problems } from '../../lib/newSignal';
import { signalById } from '../../lib/routing';
import { PayloadMap } from '../frame/PayloadMap';
import '../frame/frame.css';
import { EntryForm, firstMessage, type EntryProps } from './EntryForm';
import { Field } from './Field';
import { unstatedText } from './Required';
import { SignalChoice } from './SignalChoice';
import { Editing } from '../readOnly/Editing';

type Keyed = FrameRow & { key: number };
type Typed = Omit<FrameDraft, 'rows'> & { rows: Keyed[] };
const emptyRow = (): Keyed => ({ key: Math.random(), signal: { id: '', form: emptyForm(), values: '' }, start: '', width: '', raw: '', scale: '', offset: '' });
/** The problems of one signal, under the names that its boxes use. */
const ofRow = (problems: Problems, i: number): Problems => Object.fromEntries(Object.entries(problems).flatMap(([k, v]) => (k.startsWith(`row${i}.`) ? [[k.slice(`row${i}.`.length), v]] : [])));

/** One CAN or CAN FD frame on a port: its ID, length and rate, the signals in its payload, and the message it belongs to. */
export function FrameForm(props: EntryProps) {
  const { view, place } = props;
  const { design: d, project } = view;
  const [x, setX] = useState<Typed>(() => {
    const { rows, ...copied } = props.copy?.frame ?? {};
    return { address: '', rate: '', bytes: '8', byteOrder: '', message: firstMessage(props), ...copied, rows: rows?.map((r) => ({ ...r, key: Math.random() })) ?? [emptyRow()] };
  });
  const set = (change: Partial<Typed>) => setX((y) => ({ ...y, ...change }));
  const setRow = (i: number, change: Partial<FrameRow>) => set({ rows: x.rows.map((r, n) => (n === i ? { ...r, ...change } : r)) });
  // Keys of rows are no part of what is typed.
  const typed = { ...x, rows: x.rows.map(({ key: _key, ...r }) => r) };
  const layout = enterFrame(project, d, place, x, trialIds()).frame?.layout;
  return (
    <EntryForm
      {...props} title={`Add a frame on ${place.port.id}`} note={`${place.port.protocol}. Start from the frame, as the specification lists it.`}
      about="frame" what={`frame ${x.address.trim()}`} typed={typed} pick={x.message} onPick={(message) => set({ message })}
      check={(design, newId) => enterFrame(project, design, place, x, newId)} edit={() => frameEdit(project, place, x)}
      footnote={unstatedText(x.rows.flatMap((r) => (r.signal.id ? [] : [r.signal.form])))}
    >
      {(problems) => <>
        <Editing><div className="entry-fields">
          <Field label="Frame ID" problem={problems.address}>{(about) => <input {...about} autoFocus className="mono" placeholder="0x18F" value={x.address} onChange={(e) => set({ address: e.target.value })} />}</Field>
          <Field label="Length (bytes)" problem={problems.bytes}>{(about) => <input {...about} inputMode="numeric" value={x.bytes} onChange={(e) => set({ bytes: e.target.value })} />}</Field>
          <Field label="Rate (Hz)" problem={problems.rate}>{(about) => <input {...about} inputMode="decimal" value={x.rate} onChange={(e) => set({ rate: e.target.value })} />}</Field>
          {asksByteOrder(place.port) && (
            <Field label="Byte order" problem={problems.byteOrder}>
              {(about) => <select {...about} value={x.byteOrder} onChange={(e) => set({ byteOrder: e.target.value as FrameDraft['byteOrder'] })}><option value="">Not chosen</option><option value="little">Little-endian</option><option value="big">Big-endian</option></select>}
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
              <SignalChoice legend={`Signal ${i + 1}`} view={view} wire={{
                at: `frame ${x.address.trim()}`, bits: row.start.trim() ? `from bit ${row.start.trim()}, ${row.width.trim() || (type === 'bool' ? '1' : 'no')} bits` : '',
                scale: isNumeric(type) ? row.scale.trim() || signal?.resolution || '' : '', offset: isNumeric(type) ? row.offset.trim() : '', rate: x.rate.trim(),
                other: [row.raw && RAW_LABEL[row.raw], x.byteOrder && `${x.byteOrder}-endian`].filter(Boolean).join(', '),
              }} value={row.signal} problems={own} onChange={(signal) => setRow(i, { signal })} />
              {/* Apart from what the aircraft requires, which stands above it. */}
              <h4 className="entry-heading">Where the frame carries it</h4>
              <Editing><div className="entry-fields">
                <Field label="Start bit, from 0" problem={own.start}>{(about) => <input {...about} inputMode="numeric" value={row.start} onChange={(e) => setRow(i, { start: e.target.value })} />}</Field>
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
      </>}
    </EntryForm>
  );
}
