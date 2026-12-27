import type { AnalogChannel, AnalogEnd, Signal } from '../../../core/model/types';
import { conversionOf, endKind, unitOf } from '../../../core/analog';
import { digits } from '../../../core/analogChecks';
import { Go } from '../../lib/router';
import type { Implementation } from '../../../core/signalCatalogue';
import { hasDelay } from '../../../core/endToEndDelay';
import { shade } from '../../lib/shade';
import { DelayOutcome } from '../timing/Status';
import { KeyValue } from '../ui';
import { calledWithSource } from '../../../core/sources';
import { useProject } from '../../model/store';

/** One analog channel of a signal, on the signal's own page. */
export function AnalogImplementation({ impl, channel: c, signal }: { impl: Implementation; channel: AnalogChannel; signal: Signal }) {
  const { project } = useProject();
  const { bus, realization: r, message } = impl;
  const unit = signal.unit ? ` ${signal.unit}` : '';
  const x = c.scaling;
  const end = (side: 'source' | 'receiver', e: AnalogEnd, hz: number | undefined) => {
    const conversion = e.kind === 'converter' ? conversionOf(c, e) : undefined;
    return (
      <div className="sig-node" key={e.device}>
        <div className="label">{endKind(side, e)}</div>
        <Go to="devices" param={e.device}>{e.device}</Go>{e.port ? <span className="muted"> · {e.port}</span> : null}
        {e.kind === 'converter' && <div>{e.converter ? `${e.converter.bits} bits` : <span className="warn">Bits not stated</span>}{hz ? `, ${hz} Hz` : ''}</div>}
        {conversion && <div className="muted">1 code = {digits(conversion.step)}{unit}</div>}
      </div>
    );
  };
  const t = impl.timing;
  return (
    <article className="sig-impl">
      <div className="sig-impl-head">
        <span className="dot" style={{ background: shade(bus.color) }} aria-hidden="true" />
        <h3><Go to="analog" param={bus.name}>{bus.name}</Go></h3>
        <span className="secondary">Analog link</span>
        <span className="mono muted">{r.example ? 'Example layout' : r.id}</span>
      </div>
      <div className="sig-chain">
        {end('source', c.source, c.source.updateRateHz)}
        <span className="sig-arrow" aria-hidden="true">→</span>
        <div className="sig-node"><div className="label">Message</div><Go to="messages" param={message.id}>{calledWithSource(project, message)}</Go><div className="mono muted">{message.id}</div></div>
        <span className="sig-arrow" aria-hidden="true">→</span>
        {c.receivers.length ? c.receivers.map((e) => end('receiver', e, e.sampleRateHz)) : <span className="warn">No receiver</span>}
      </div>
      <div className="sig-grid">
        <KeyValue rows={[
          ['Channel', <Go to="analog" param={bus.name} target={{ realization: r.id, channel: c.id }}>{signal.name} on Analog I/O</Go>],
          ['Carried as', c.quantity === 'current' ? 'Current' : 'Voltage'],
          ['Scaling', x ? `${digits(x.elecLow)} ${unitOf(c)} = ${digits(x.engLow)}${unit}, ${digits(x.elecHigh)} ${unitOf(c)} = ${digits(x.engHigh)}${unit}` : undefined],
        ]} />
        <KeyValue rows={[
          ['Slowest delay', t ? <DelayOutcome outcome={t} /> : hasDelay(signal) ? 'Not checked' : 'No specified delay'],
        ]} />
      </div>
    </article>
  );
}
