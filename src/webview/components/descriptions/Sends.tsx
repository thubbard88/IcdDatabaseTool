import type { DeviceType, PortType, Signal } from '../../model/types';
import { lackingOn, portsOf, type Packing, type Sent } from '../../lib/descriptions/packings';
import { asBus, type Missing } from '../../lib/eligibility';
import { frameAddress, frameName, frameWord, placeOf } from '../../lib/frames';
import { ratesText } from '../../lib/interfaces';
import type { InstanceDesign, InterfaceRevision } from '../../lib/instances/types';
import { position } from '../../lib/layout';
import { isNumeric } from '../../lib/newSignal';
import { requiredFigure, sharedFigure, specifiedSignalFigure, specifiedStep } from '../../lib/origin';
import { addressWords, payloadRule, valueOf } from '../../lib/protocols';
import { Go } from '../../lib/router';
import { list, plural, signalById } from '../../lib/routing';
import { useProject } from '../../model/store';
import { SourcedValue } from '../instances/SourcedValue';
import { Panel } from '../ui';
import { takesWords } from '../../lib/descriptions/entry';
import { takesFrames } from '../../lib/descriptions/frameEntry';
import { MissingLinks } from './Complete';

/** What a field's note says beside where it is. Its own bit numbers are dropped, as the position is given already. */
const meaning = (detail = '') => detail.split(' · ').filter((x) => x && !/^bits? \d/.test(x)).map((x) => `, ${x}`).join('');

/** What is packed, as rows of frames or words. */
function Frames({ d, packing }: { d: InstanceDesign; packing: Packing }) {
  const { project } = useProject();
  const protocol = packing.protocols.length === 1 ? packing.protocols[0] : undefined;
  const bus = protocol === undefined ? undefined : asBus(protocol);
  const words = addressWords(bus);
  const unit = frameWord(bus);
  // A protocol that fixes the length, as a word of 32 bits, has nothing to state.
  const sized = !(bus && valueOf(payloadRule(bus.protocol))?.fixed);
  const title = `${words.isName ? 'Word' : 'Frame'}s of ${packing.encoding.name ?? protocol ?? packing.encoding.id}`;
  return (
    <div className="scroll-x">
      <table className="t" aria-label={title} style={{ minWidth: 760 }}>
        <thead><tr>
          <th scope="col">{words.isName ? words.title : unit}</th>{!words.isName && <th scope="col">{words.title}</th>}
          <th scope="col">Rate</th>{sized && <th scope="col">Payload</th>}<th scope="col">Signals and bits</th><th scope="col">Other bits</th>
        </tr></thead>
        <tbody>
          {packing.encoding.frames.map((f) => {
            const other = f.layout?.fields.filter((x) => !x.signalId && !(Array.isArray(x.code) ? x.code : x.code ? [x.code] : []).some((c) => c.signalId)) ?? [];
            const ids = [...new Set([...(f.signalIds ?? []), ...(f.layout?.fields.flatMap((x) => (x.signalId ? [x.signalId] : [])) ?? [])])];
            const address = <SourcedValue figure={sharedFigure(f, 'address', true, bus)} mono />;
            return (
              <tr key={f.id} data-frame={f.id}>
                <th scope="row">{words.isName ? address : frameName(bus, f) || <span className="mono muted">{f.id}</span>}</th>
                {!words.isName && <td>{address}</td>}
                <td><SourcedValue figure={sharedFigure(f, 'rate', true, bus)} /></td>
                {sized && <td>{f.payloadBytes === undefined ? <span className="muted">Not stated</span> : plural(f.payloadBytes, 'byte')}</td>}
                <td>
                  {ids.map((id) => {
                    const s = signalById(project, id);
                    const place = placeOf(f.layout, id);
                    const step = s && isNumeric(s.type) ? specifiedStep(s, f, true) : undefined;
                    return (
                      <div key={id}>
                        <Go to="signals" param={id}>{s?.name ?? id}</Go>{' '}
                        {place && f.layout ? <span className="muted">{position(f.layout, place.field)}</span> : <span className="warn">no bits</span>}
                        {step?.text !== undefined && <span className="desc-step"> <SourcedValue figure={step} label="step" /></span>}
                      </div>
                    );
                  })}
                </td>
                <td>{other.length ? other.map((x) => <div key={x.tag}>{x.name} <span className="muted">{f.layout ? position(f.layout, x) : ''}{meaning(x.detail)}</span></div>) : <span className="muted">None</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const speed = (x: PortType) => [x.protocol, x.variant, x.direction?.toLowerCase(), x.rates?.length ? ratesText(x.rates) : undefined].filter(Boolean).join(' · ');

/** Where a signal is in the packings of its message, by port: "A429-TX1 label 206, bits 11–29". */
function OnTheWire({ sent, signalId }: { sent: Sent; signalId: string }) {
  const places = sent.packings.flatMap((p) => {
    const bus = p.protocols.length === 1 ? asBus(p.protocols[0]) : undefined;
    return p.encoding.frames.flatMap((f) => {
      const x = placeOf(f.layout, signalId);
      return x && f.layout ? [{ key: `${p.encoding.id} ${f.id}`, text: `${list(p.ports) || p.encoding.name || 'No port'} ${frameName(bus, f) || frameAddress(bus, f) || frameWord(bus)}, ${position(f.layout, x.field)}` }] : [];
    });
  });
  return places.length ? <>{places.map((x) => <div key={x.key}>{x.text}</div>)}</> : <span className="muted">No place in a frame yet</span>;
}

/** The logical layer of one message: what each signal is, with where each figure comes from. */
function Signals({ sent }: { sent: Sent }) {
  const { project } = useProject();
  const m = sent.message!;
  const figure = (s: Signal, x: 'rate' | 'range' | 'resolution') => (isNumeric(s.type) || x === 'rate' ? <SourcedValue figure={requiredFigure(s, x)} /> : <span className="muted">Not applicable</span>);
  return (
    <div>
      <h3>Signals of <Go to="messages" target={{ definition: ownerOf(project.records?.definitions, m.id), revision: m.id }}>{m.name} {m.label}</Go></h3>
      {m.signalIds.length === 0 ? <p className="muted">It has no signals.</p> : (
        <div className="scroll-x">
          <table className="t" aria-label={`Signals of ${m.name}`} style={{ minWidth: 900 }}>
            <thead><tr><th scope="col">Signal</th><th scope="col">Type, unit</th><th scope="col">Range</th><th scope="col">Resolution</th><th scope="col">Rate</th><th scope="col">Source delay</th><th scope="col">On the wire</th></tr></thead>
            <tbody>
              {m.signalIds.map((id) => {
                const s = signalById(project, id);
                if (!s) return <tr key={id}><th scope="row"><span className="error">{id} (does not exist)</span></th><td colSpan={6} /></tr>;
                return (
                  <tr key={id}>
                    <th scope="row"><Go to="signals" param={id}>{s.name}</Go><div className="mono muted">{id}</div></th>
                    <td>{s.type}{isNumeric(s.type) && (s.unit ? ` · ${s.unit}` : <div className="muted">no unit is stated</div>)}{s.type === 'enum' && <div className="muted">{list(s.enumValues?.filter((v) => !v.reserved).map((v) => v.name) ?? []) || 'no values'}</div>}</td>
                    <td>{figure(s, 'range')}</td>
                    <td>{figure(s, 'resolution')}</td>
                    <td>{figure(s, 'rate')}</td>
                    <td><SourcedValue figure={specifiedSignalFigure(s, 'sourceDelay')} /></td>
                    <td><OnTheWire sent={sent} signalId={id} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const ownerOf = (definitions: InstanceDesign['definitions'] | undefined, revision: string) => definitions?.find((x) => x.revisions.some((r) => r.id === revision))?.id;

/** What the unit sends: by port, then word or frame, then signal. */
export function Sends({ d, revision, type, sent, onAdd, onRevisions, onDescribe }: {
  d: InstanceDesign;
  /** Absent while the description says only its ports. */
  revision?: InterfaceRevision;
  type?: DeviceType; sent: Sent[];
  /** Opens the form of a word or a frame on a port. Absent without a part that has the ports. */
  onAdd?: (port: string) => void;
  /** Opens the form of the whole specification, while there is none. */
  onDescribe: () => void;
  /** Leads to where a new revision is made. */
  onRevisions: () => void;
}) {
  const { project } = useProject();
  const all = revision ? portsOf(d, revision, type) : type?.ports ?? [];
  const ports = all.filter((x) => x.direction !== 'Receive' && (x.direction === 'Transmit' || takesWords(x) || takesFrames(x) || sent.some((s) => s.ports.includes(x))));
  const released = revision?.state === 'released';
  const nowhere = sent.filter((s) => !s.ports.length);
  const message = (s: Sent, port?: PortType) => {
    const mine = port ? s.packings.filter((x) => x.ports.includes(port.id)) : s.packings;
    const lacking: Missing[] = port ? lackingOn(project, s, port) : [];
    return (
      <div key={s.output.id} className="desc-output">
        <h3>{s.message && port && !takesWords(port) && !takesFrames(port) ? <Go to="messages" target={{ definition: ownerOf(project.records?.definitions, s.message.id), revision: s.message.id }}>{s.message.name} {s.message.label}</Go> : s.message ? <>{s.message.name} {s.message.label}</> : <span className="error">{s.output.definition} (does not exist)</span>}{!s.output.required && <span className="muted"> optional</span>}</h3>
        {s.unknown.length > 0 && <p className="warn">It names {list(s.unknown)}, which {s.unknown.length === 1 ? 'is no port' : 'are no ports'} of this hardware.</p>}
        {mine.map((x) => (
          <div key={x.encoding.id}>
            {x.protocols.length !== 1 && <p className="muted">No record says for which protocol {x.encoding.name ?? x.encoding.id} is.</p>}
            <Frames d={d} packing={x} />
          </div>
        ))}
        {!mine.length && port && s.message && (port.protocol && lacking.length ? <p className="warn">No frame yet for this port: <MissingLinks missing={lacking} /></p> : <p className="muted">Its channel and scaling come with the installed LRU.</p>)}
        {mine.length > 0 && lacking.length > 0 && <p className="warn">Missing: <MissingLinks missing={lacking} /></p>}
      </div>
    );
  };
  const entry = !!onAdd && ports.some((x) => takesWords(x) || takesFrames(x));
  if (!sent.length && !entry) return <Panel title="Sends"><p className="muted">It sends nothing yet.</p></Panel>;
  return (
    <>
      <Panel title="Sends" note="By port, then word or frame, then signal">
        <div className="stack">
          {!revision && <p>So far only the part and its ports are described. <button type="button" className="sig-link" onClick={onDescribe}>Say what it sends and needs</button></p>}
          {entry && released && <p id="desc-sends-released" className="muted">Revision {revision.label} is released and cannot be changed. Make a new revision under Revisions. <button type="button" className="sig-link" onClick={onRevisions}>Open Revisions</button></p>}
          {ports.map((port) => {
            const mine = sent.filter((s) => s.ports.includes(port));
            return (
              <section key={port.id} aria-label={`Port ${port.id}`} className="stack">
                <h3 className="desc-port">
                  Port {port.id} <span className="muted">{speed(port)}</span>
                  {onAdd && (takesWords(port) || takesFrames(port)) && <button type="button" className="btn" aria-label={`Add ${takesWords(port) ? 'word' : 'frame'} on ${port.id}`} disabled={released} aria-describedby={released ? 'desc-sends-released' : undefined} onClick={() => onAdd(port.id)}>Add {takesWords(port) ? 'word' : 'frame'}</button>}
                </h3>
                {mine.length ? mine.map((s) => message(s, port)) : <p className="muted">Nothing is sent through it.</p>}
              </section>
            );
          })}
          {nowhere.length > 0 && <section aria-label="No port chosen" className="stack"><h3 className="desc-port">No port chosen</h3>{nowhere.map((s) => message(s))}</section>}
        </div>
      </Panel>
      {sent.length > 0 && <Panel title="Signals" note="The logical layer, shared by every port">
        <div className="stack">{sent.filter((s, i) => s.message && sent.findIndex((y) => y.message === s.message) === i).map((s) => <Signals key={s.output.id} sent={s} />)}</div>
      </Panel>}
    </>
  );
}
