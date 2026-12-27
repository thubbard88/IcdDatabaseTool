import type { Problem } from '../../lib/addSignal';
import { RAW_LABEL, RAW_TYPES, type Assignment, type Encoded, type Placement } from '../../lib/addSignalFrames';
import { rangeOfCodes } from '../../../core/encoding';
import type { Signal } from '../../../core/model/types';
import { Pick as Choice, Text } from '../guided/fields';

export type FieldText = Placement & Encoded;

interface Props {
  /** What the names of its controls start with, so that a problem can take the focus to one. */
  prefix: string;
  signal: Signal;
  value: FieldText;
  unit: string;
  words: boolean;
  bnr: boolean;
  problems: Problem[];
  onChange: (part: Partial<FieldText>) => void;
}

/** Where a signal sits in its frame and how it is encoded, inside a form. */
export function EncodingFields({ prefix, signal: s, value: a, unit, words, bnr, problems, onChange }: Props) {
  const float = a.raw === 'float' || a.raw === 'double';
  const scaled = s.type === 'float' || s.type === 'uint';
  const text = (field: keyof FieldText, label: string, more: { hint?: string; numeric?: boolean } = {}) =>
    <Text field={`${prefix}-${field}`} label={label} value={a[field]} onChange={(v) => onChange({ [field]: v })} problems={problems} {...more} />;
  return (
    <>
      {s.type === 'bool' || bnr ? <div className="field"><span>Raw type</span><div className="readonly">{bnr ? 'BNR, two’s complement' : 'Boolean'}</div></div> : (
        <Choice field={`${prefix}-raw`} label="Raw type" value={a.raw} problems={problems} onChange={(v) => onChange({ raw: v as Assignment['raw'] })}>
          {RAW_TYPES.filter((t) => s.type !== 'enum' || (t !== 'float' && t !== 'double')).map((t) => <option key={t} value={t}>{RAW_LABEL[t]}</option>)}
        </Choice>
      )}
      {!bnr && text('start', `First ${unit}`, { numeric: true, hint: words ? 'Counted from 0, so 10 is bit 11 of the word' : undefined })}
      {text('width', bnr ? 'Width with the sign, bits' : `Width, ${unit}s`, { numeric: true, hint: bnr ? 'Data ends at bit 28, the sign is bit 29' : undefined })}
      {scaled && text('scale', `Scale${s.unit ? `, ${s.unit}` : ''} per count`, { numeric: true })}
      {scaled && !bnr && text('offset', `Offset${s.unit ? `, ${s.unit}` : ''}`, { numeric: true })}
      {!float && !bnr && s.type !== 'bool' && text('invalid', 'Invalid codes', { hint: 'For example 255. Blank if none' })}
      {!float && !bnr && s.type !== 'bool' && text('reserved', 'Reserved codes', { hint: 'For example 251-254' })}
    </>
  );
}

/** Sets counts aside that nothing has been said about. */
export function SpareCodes({ value: a, spare, onChange }: { value: Encoded; spare: { from: number; to: number }; onChange: (part: Partial<Encoded>) => void }) {
  if (a.invalid.trim() || a.reserved.trim()) return null;
  const rest = spare.to > spare.from ? rangeOfCodes({ from: spare.from, to: spare.to - 1 }) : '';
  return <button type="button" className="btn" onClick={() => onChange({ invalid: String(spare.to), reserved: rest })}>Set {spare.to} as invalid{rest && ` and ${rest} as reserved`}</button>;
}
