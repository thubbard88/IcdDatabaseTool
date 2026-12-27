import type { ReactNode } from 'react';
import type { AnalogChannel, AnalogEnd, AnalogReceiverEnd, Signal } from '../../../core/model/types';
import { codesOf, compliance, conversionOf, converterProblem, endKind, filterPoints, loading, noiseFreeStep, readings, scalingLine, unitOf, validSpan } from '../../../core/analog';
import { errorBudget } from '../../../core/analogBudget';
import { digits } from '../../../core/analogChecks';
import { budgetField, fieldRef, receiverSide, type Side } from '../../../core/analogEdit';
import { Panel, Stat } from '../ui';
import { NotStated } from './FieldGroups';

interface Props {
  c: AnalogChannel;
  r: AnalogReceiverEnd;
  signal?: Signal;
  /** Opens the field that holds a missing figure. */
  onField: (ref: string) => void;
}

const withUnit = (s: Signal | undefined) => (n: number) => `${digits(n)}${s?.unit ? ` ${s.unit}` : ''}`;
const Region = ({ label, children }: { label: string; children: ReactNode }) => <div className="scroll-x" tabIndex={0} role="region" aria-label={label}>{children}</div>;

/** The line between value and wire, the codes of each converter, and the figures that are often confused: code size and noise. */
export function TransferPanel({ c, r, signal, onField }: Props) {
  const eng = withUnit(signal);
  const elec = unitOf(c);
  const line = scalingLine(c);
  const x = c.scaling;
  const ends: { side: Side; e: AnalogEnd; what: 'source' | 'receiver' }[] = [{ side: 'source' as const, e: c.source as AnalogEnd, what: 'source' as const }, { side: receiverSide(r.device), e: r as AnalogEnd, what: 'receiver' as const }].filter(({ e }) => e.kind === 'converter');
  const gap = (side: Side, key: string, label: string) => <NotStated label={label} onClick={() => onField(fieldRef(side, key))} />;
  return (
    <Panel title="Transfer" note="How the value becomes a voltage, a current or a code">
      {!x || !line
        ? <p>Scaling: {x ? <span className="error">the two points coincide, so there is no line between them.</span> : gap('channel', 'scaling', 'the scaling')}</p>
        : <p className="mono">{digits(line.slope)} {elec} per {signal?.unit || 'unit'}: {eng(x.engLow)} is {digits(x.elecLow)} {elec}, {eng(x.engHigh)} is {digits(x.elecHigh)} {elec}</p>}
      {ends.map(({ side, e, what }) => {
        const codes = codesOf(e);
        const conversion = conversionOf(c, e);
        const noise = noiseFreeStep(c, e);
        const need = <span className="warn">Needs {codes ? 'scaling' : 'bits and range'}</span>;
        const at = (v: number | undefined) => (codes && line && v !== undefined ? codes.code(line.toElec(v)).toString().replace('-', '−') : undefined);
        return (
          <section key={side} aria-label={`${endKind(what, e)} of ${e.device}`} style={{ marginTop: 14 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 13 }}>{e.device}, {endKind(what, e)}</h3>
            <div className="an-figures">
              <Stat label="Bits" value={e.converter ? e.converter.bits : gap(side, 'converter', `the bits of ${e.device}`)} />
              <Stat label={`One code, ${elec}`} value={codes ? `${digits(codes.lsb)} ${elec}` : !e.range ? gap(side, 'range', `the range of ${e.device}`) : need} />
              <Stat label="One code, in the signal" value={conversion ? eng(conversion.step) : need} />
              <Stat label="Noise-free step" value={!e.errors?.noise ? gap(side, 'errors.noise', `the noise of ${e.device}`) : noise?.eng !== undefined ? eng(noise.eng) : need} />
              {e.errors?.enob && <Stat label="Effective bits" value={e.errors.enob.value} />}
            </div>
            {codes && conversion ? (
              <p className="secondary" style={{ fontSize: 13 }}>
                <span className="mono">value = {digits(conversion.scale)} × code {conversion.offset < 0 ? '−' : '+'} {digits(Math.abs(conversion.offset))}</span>. Codes run from {String(codes.min).replace('-', '−')} to {codes.max}.
                {at(signal?.min) !== undefined && at(signal?.max) !== undefined && <> The signal uses {at(signal!.min)} to {at(signal!.max)}.</>}
                {what === 'receiver' && [['below', r.invalidBelow], ['above', r.invalidAbove]].map(([word, v]) => (typeof v === 'number' ? <span key={word}> Invalid {word} code {String(codes.rawCode(v)).replace('-', '−')}, which is {eng(line!.toEng(v))}.</span> : null))}
              </p>
            ) : <p className="warn" style={{ fontSize: 13 }}>No codes: {converterProblem(e) ?? 'the scaling is not stated'}.</p>}
          </section>
        );
      })}
      {line && <TransferPlot c={c} r={r} signal={signal} />}
    </Panel>
  );
}

function TransferPlot({ c, r, signal }: Pick<Props, 'c' | 'r' | 'signal'>) {
  const line = scalingLine(c)!;
  const s = c.scaling!;
  const span = validSpan(c, signal);
  const elec = unitOf(c);
  const ys = [s.elecLow, s.elecHigh, ...(r.range ? [r.range.low, r.range.high] : []), ...(span ? [span.low, span.high] : []), ...[r.invalidBelow, r.invalidAbove].filter((v) => v !== undefined)];
  const xs = [s.engLow, s.engHigh, ...(signal?.min !== undefined ? [signal.min] : []), ...(signal?.max !== undefined ? [signal.max] : [])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const X = (v: number) => 60 + ((v - x0) / (x1 - x0)) * 440;
  const Y = (v: number) => 170 - ((v - y0) / (y1 - y0)) * 150;
  const level = (v: number | undefined, className: string, label: string) => v !== undefined && <g key={label}><line x1={60} x2={500} y1={Y(v)} y2={Y(v)} className={className} /><text x={505} y={Y(v) + 4}>{label}</text></g>;
  return (
    <svg className="an-plot" viewBox="0 0 580 200" role="img" aria-label={`Straight line from ${digits(s.elecLow)} ${elec} at ${digits(s.engLow)} to ${digits(s.elecHigh)} ${elec} at ${digits(s.engHigh)}${span ? `. The signal uses ${digits(span.low)} to ${digits(span.high)} ${elec}` : ''}.`}>
      {span && <rect x={60} width={440} y={Y(span.high)} height={Y(span.low) - Y(span.high)} className="span" />}
      {r.range && <rect x={60} width={440} y={Y(r.range.high)} height={Y(r.range.low) - Y(r.range.high)} className="range" />}
      <line x1={60} x2={60} y1={20} y2={170} className="axis" /><line x1={60} x2={500} y1={170} y2={170} className="axis" />
      <line x1={X(x0)} y1={Y(line.toElec(x0))} x2={X(x1)} y2={Y(line.toElec(x1))} className="line" />
      {level(r.invalidBelow, 'limit', 'Invalid below')}{level(r.invalidAbove, 'limit', 'Invalid above')}
      <text x={54} y={24} textAnchor="end">{digits(y1)} {elec}</text><text x={54} y={174} textAnchor="end">{digits(y0)} {elec}</text>
      <text x={60} y={190}>{digits(x0)} {signal?.unit}</text><text x={500} y={190} textAnchor="end">{digits(x1)} {signal?.unit}</text>
    </svg>
  );
}

const RESULT = {
  pass: ['ok', 'Within the accuracy at the worst case'], estimate: ['warn', 'Within the accuracy at the worst case by estimate, not proven'], over: ['warn', 'Over the accuracy at the worst case, within it as a root sum of squares'], fails: ['error', 'Over the accuracy, even as a root sum of squares'],
  incomplete: ['warn', 'Incomplete. Terms that are not stated can only add to these totals'], 'no-limit': ['', 'Not judged, because the signal has no accuracy'],
} as const;

export function BudgetPanel({ c, r, signal, onField, accuracy }: Props & { accuracy: ReactNode }) {
  const b = errorBudget(c, r, signal);
  const eng = withUnit(signal);
  const elec = unitOf(c);
  const size = (n: number | undefined, f: (n: number) => string) => (n === undefined ? <span className="muted">Not known</span> : f(n));
  const [tone, text] = RESULT[b.result];
  const drive = compliance(c);
  const load = loading(c);
  return (
    <Panel title={`Error budget to ${r.device}`} note={b.complete ? undefined : <span className="warn">Incomplete</span>}>
      <Region label={`Error terms to ${r.device}`}>
        <table className="t an-table" style={{ minWidth: 680 }}>
          <thead><tr><th scope="col">Term</th><th scope="col">At</th><th scope="col">As stated</th><th scope="col" className="num">{elec}</th><th scope="col" className="num">In the signal</th><th scope="col">Basis</th></tr></thead>
          <tbody>
            {b.terms.map((t) => {
              const field = t.missing ? budgetField(c, r, t) : undefined;
              return (
                <tr key={`${t.end}/${t.key}`}>
                  <th scope="row">{t.label}</th><td>{t.device}</td>
                  <td>{t.entered ?? (field ? <NotStated label={`${t.label.toLowerCase()} of ${t.device}`} onClick={() => onField(fieldRef(field.side, field.key))} /> : 'Not stated')}{t.entered && t.missing && <div className="warn">{t.missing}</div>}</td>
                  <td className="num mono">{size(t.elec, (n) => `${digits(n)} ${elec}`)}</td><td className="num mono">{size(t.eng, eng)}</td>
                  <td className={t.basis === 'assumed' ? 'warn' : undefined}>{t.basis === 'derived' ? 'worked out' : t.basis ?? 'none'}{t.ref && <div className="muted">{t.ref}</div>}</td>
                </tr>
              );
            })}
            {([['Worst case', b.worst], ['Root sum of squares', b.rss]] as const).map(([label, t]) => (
              <tr key={label}><th scope="row">{label}{b.complete ? '' : ', known part'}</th><td /><td /><td className="num mono">{digits(t.elec)} {elec}</td><td className="num mono"><strong>{size(t.eng, eng)}</strong></td><td /></tr>
            ))}
          </tbody>
        </table>
      </Region>
      <p style={{ margin: '12px 0 0' }}>Accuracy needed: {accuracy}. <span className={tone}>{text}{b.result === 'over' && !b.complete ? ' of the terms stated' : ''}.</span></p>
      <ul className="an-notes">
        <li>Each term is taken at the full range of its end. The worst case adds them up and decides the result. The root sum of squares assumes the terms are independent.</li>
        {b.missing.length > 0 && <li className="warn">Not stated: {b.missing.join(', ')}.</li>}
        {b.estimates.length > 0 && <li>Not datasheet limits: {b.estimates.join(', ')}.</li>}
        {load.loadOhm !== undefined && <li>{c.quantity === 'voltage' ? 'The receivers together load the source with' : 'The loop resistance is'} {digits(load.loadOhm)} ohms.</li>}
        {drive && <li className={drive.ok === false ? 'error' : drive.ok ? undefined : 'warn'}>{drive.ok === undefined ? `Whether the output can drive the loop is not known. Not stated: ${drive.missing.join(', ')}.` : `The loop needs ${digits(drive.neededV!)} V at full current and ${c.source.device} can drive ${digits(drive.hasV!)} V${drive.ok ? '' : ', which is not enough'}.`}{drive.ok === undefined && !c.source.complianceV && <> <NotStated label={`the compliance voltage of ${c.source.device}`} onClick={() => onField(fieldRef('source', 'complianceV'))} /></>}</li>}
        <li>The error from sampling is a separate figure, under Delay.</li>
      </ul>
    </Panel>
  );
}

export function FilterPanel({ c, r, signal, onField }: Props) {
  const ends: { side: Side; e: AnalogEnd; what: 'source' | 'receiver' }[] = [{ side: 'source' as const, e: c.source as AnalogEnd, what: 'source' as const }, { side: receiverSide(r.device), e: r as AnalogEnd, what: 'receiver' as const }].filter(({ e }) => e.kind === 'converter');
  const want = r.kind === 'converter' ? r.filter?.requiredRejectionDb : undefined;
  return (
    <Panel title="Anti-aliasing" note={signal?.bandwidthHz === undefined ? undefined : `Signal bandwidth ${signal.bandwidthHz} Hz`}>
      {ends.length === 0 ? <p className="muted">Nothing on this path samples the signal.</p> : (
        <Region label={`Filter attenuation to ${r.device}`}>
          <table className="t an-table" style={{ minWidth: 520 }}>
            <thead><tr><th scope="col">Where</th><th scope="col">At</th><th scope="col" className="num">Frequency</th><th scope="col">Attenuation</th></tr></thead>
            <tbody>
              {ends.flatMap(({ side, e, what }) => filterPoints(what, e, signal?.bandwidthHz).map((x) => {
                const short = x.key === 'alias' && want && typeof x.db === 'number' && x.db < want.value - 1e-9;
                return (
                  <tr key={side + x.key}>
                    <th scope="row">{x.label}</th><td>{e.device}</td><td className="num mono">{x.hz === undefined ? 'Not known' : `${digits(x.hz)} Hz`}</td>
                    <td>{typeof x.db === 'number' ? <span className={short ? 'mono error' : 'mono'}>{x.db.toFixed(1)} dB{short ? ', less than required' : ''}</span> : !e.filter ? <NotStated label={`the filter of ${e.device}`} onClick={() => onField(fieldRef(side, 'filter'))} /> : <span className="warn">Not known: {x.db}</span>}</td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </Region>
      )}
      {r.kind === 'converter' && <p className="secondary" style={{ marginTop: 10, fontSize: 13 }}>{want ? `The project requires ${digits(want.value)} dB at the lowest frequency that aliases (${want.basis}${want.ref ? `, ${want.ref}` : ''}).` : 'The project states no required attenuation, so none is assumed.'}</p>}
    </Panel>
  );
}

const STATE = { ok: ['ok', 'Safe'], unsafe: ['error', 'Unsafe'], unassessed: ['warn', 'Unassessed'] } as const;

export function ReadingPanel({ c, r, signal, onField }: Props) {
  const eng = withUnit(signal);
  return (
    <Panel title={`What ${r.device} reads`}>
      <Region label={`What ${r.device} reads`}>
        <table className="t an-table" style={{ minWidth: 620 }}>
          <thead><tr><th scope="col">Condition</th><th scope="col">At the input</th><th scope="col">Code</th><th scope="col">Value</th><th scope="col">Detected or read correctly?</th></tr></thead>
          <tbody>
            {readings(c, r, signal).map((x) => (
              <tr key={x.key}>
                <th scope="row">{x.condition}</th>
                <td className="mono">{x.elec === undefined ? 'Not known' : `${digits(x.elec)} ${unitOf(c)}`}</td>
                <td className="mono">{x.code === undefined ? (r.kind === 'direct' ? 'None' : 'Not known') : String(x.code).replace('-', '−')}</td>
                <td className="mono">{x.eng === undefined ? 'Not known' : eng(x.eng)}</td>
                <td><span className={`badge ${STATE[x.state][0]}`}>{STATE[x.state][1]}</span> {x.verdict}{x.gap && <> <NotStated label={`what is missing for ${x.condition}`} onClick={() => onField(fieldRef(x.gap!.at === 'receiver' ? receiverSide(r.device) : x.gap!.at, x.gap!.key))} /></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Region>
    </Panel>
  );
}
