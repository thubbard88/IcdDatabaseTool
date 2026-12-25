import { NOT_STATED, type Figure } from '../../lib/origin';
import { ValueFrom } from './ValueFrom';
import './sourcedValue.css';

/** A figure with its label and where it comes from: "Rate 50 Hz · inherited Specified". */
export function SourcedValue({ figure, label, mono, refused }: { figure: Figure; label?: string; mono?: boolean; refused?: boolean }) {
  const { text, here, origin } = figure;
  const value = text === undefined ? <span className="muted">{NOT_STATED}</span> : <span className={mono ? 'mono' : undefined}>{text}</span>;
  return (
    <span className="sourced">
      {label !== undefined && <span className="sourced-label">{label} </span>}
      {/* A value that nobody has stated is not one that was inherited. */}
      {here === undefined || (!here && text === undefined) ? value : <ValueFrom here={here} refused={refused}>{value}</ValueFrom>}
      {' '}<span className="sourced-origin">{origin}</span>
    </span>
  );
}
