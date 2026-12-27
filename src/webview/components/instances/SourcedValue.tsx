import { NOT_STATED, type Figure } from '../../../core/origin';
import { ValueFrom } from './ValueFrom';
import './sourcedValue.css';

/**
 * A figure with its label. Where it comes from is said by the column it stands in, so only a value of one LRU is marked:
 * "25 Hz set here".
 */
export function SourcedValue({ figure, label, mono, refused }: { figure: Figure; label?: string; mono?: boolean; refused?: boolean }) {
  const { text, here } = figure;
  const value = text === undefined ? <span className="muted">{NOT_STATED}</span> : <span className={mono ? 'mono' : undefined}>{text}</span>;
  return (
    <span className="sourced">
      {label !== undefined && <span className="sourced-label">{label} </span>}
      {here ? <ValueFrom here refused={refused}>{value}</ValueFrom> : value}
    </span>
  );
}
