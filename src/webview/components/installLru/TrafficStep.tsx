import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { keptDesign } from '../../../core/stored/records';
import { alike, changePort, encodingFor, fittingEncodings, installProblems, isSent, lacking, lruField, missingPorts, nameOf, newPortsAt, portField, portsFor, portsUsed, readersFor, sendOf, sentBy, sourcesFor, takeBack, toldByPort, wireKey, withAlike, withNewPorts, withPermit, withPort, withReaders, without, type Choice, type LruForm, type SendForm, type Sent } from '../../lib/installLru';
import type { InterfaceOutput } from '../../../core/instances/types';
import { permitText } from '../../../core/installPermit';
import { definitionRevision, deviceName, interfaceRevision } from '../../../core/instances/values';
import { inputsText } from '../../../core/hardware';
import { aPort } from '../../../core/newPort';
import { addressWords } from '../../../core/protocols';
import { list, plural } from '../../../core/routing';
import { Check, Pick, Text } from '../guided/fields';
import { NewPortLine } from '../guided/NewPortLine';
import { Panel } from '../ui';
import type { StepProps } from './InstallLru';

const capital = (x: string) => x[0].toUpperCase() + x.slice(1);
/** With more receivers than this, they can be searched. */
const MANY = 12;
const toggled = (all: string[], x: string, on: boolean) => (on ? [...all, x] : all.filter((y) => y !== x));

export function TrafficStep(props: StepProps) {
  const { at, draft, editLru, problems } = props;
  const sent = useMemo(() => sentBy(at, draft), [at, draft]);
  return (
    <div className="as-body">
      <div className="as-main">
        <Clashes {...props} sent={sent} />
        {draft.lrus.map((l, i) => (
          <Panel key={l.id} title={nameOf(l, i)} note={draft.group.trim() && `${draft.group.trim()}, channel ${l.channel.trim()}`}>
            <h3>Sends</h3>
            {!at.own?.outputs.length && <p className="muted">Nothing.</p>}
            {at.own?.outputs.map((o) => <Output key={o.id} {...props} lru={l} name={nameOf(l, i)} output={o} sent={sent} />)}
            <h3 className="as-gap">Reads</h3>
            {!at.own?.inputs.length && <p className="muted">Nothing.</p>}
            <div className="as-form">
              {at.own?.inputs.flatMap((input) => {
                const choices = sourcesFor(at, draft, sent, l, input);
                const chosen = l.sources[input.id] ?? '';
                const far = choices.find((c) => c.key === chosen && !c.reached);
                return [
                  <Pick
                    key={input.id} field={lruField(l, `source-${input.id}`)} label={`Source of ${input.name}${input.required ? '' : ', optional'}`} value={chosen} problems={problems}
                    onChange={(source) => editLru(l.id, (x) => ({ ...x, sources: { ...x.sources, [input.id]: source } }))}
                    hint={!choices.length ? 'No LRU sends a message that it accepts' : far ? <span className="warn">It cannot be delivered. {far.detail ?? `${capital(far.why!)}.`}</span> : !chosen && input.required ? <span className="warn">Required. It is an error until it has a source</span> : undefined}
                  >
                    <option value="">{input.required ? 'Not assigned' : 'Not used'}</option>
                    {choices.map((c) => <option key={c.key} value={c.key}>{c.text}</option>)}
                  </Pick>,
                  ...(input.configurable?.includes('address') ? [<Text key={`${input.id} strap`} field={lruField(l, `strap-${input.id}`)} label={`ID it is strapped to, for ${input.name}`} placeholder="Not stated" value={l.strapped?.[input.id] ?? ''} problems={problems} onChange={(text) => editLru(l.id, (x) => ({ ...x, strapped: { ...x.strapped, [input.id]: text } }))} />] : []),
                ];
              })}
            </div>
          </Panel>
        ))}
      </div>
    </div>
  );
}

/** Addresses that two frames on one bus would have, and what can be done about it. */
function Clashes({ base, at, draft, edit, sent }: StepProps & { sent: Sent[] }) {
  const own = at.own;
  const clashing = sent.flatMap((s) => s.frames.filter((f) => f.clash).map((f) => ({ s, f })));
  const permits = own?.outputs.filter((o) => draft.permit?.includes(o.id)) ?? [];
  const line = useRef<HTMLParagraphElement>(null);
  const [pressed, setPressed] = useState(false);
  // The button is gone once it was pressed: the focus goes to what says that it was done.
  useEffect(() => { if (pressed && permits.length) line.current?.focus(); }, [pressed, permits.length]);
  if (!own || (!clashing.length && !permits.length)) return null;
  const fixed = clashing.filter(({ s }) => !s.canSet);
  // Where the address is a name, it belongs to the message and no LRU can have its own.
  const open = own.outputs.filter((o) => fixed.some(({ s }) => s.output.id === o.id && !addressWords(s.bus).isName));
  const nameOfOutput = (id: string) => definitionRevision(at.d, own.outputs.find((o) => o.id === id)!.definition)?.name ?? id;
  const nounOf = (id: string) => addressWords((sent.find((s) => s.output.id === id && !addressWords(s.bus).isName) ?? sent[0]).bus).noun;
  // Told of the description as it is without what was permitted here, which is what the change starts from.
  const was = interfaceRevision(keptDesign(base), draft.revision);
  const allow = (id: string, on: boolean) => { setPressed(on); edit((d) => withPermit(d, id, on)); };
  return (
    <>
      {clashing.length > 0 && (
        <div className="callout warn" role="status">
          <strong>{clashing.length === 1 ? 'An address is used twice on one bus' : 'Addresses are used twice on one bus'}</strong>
          <ul className="as-list">{clashing.map(({ s, f }) => <li key={`${s.lru.id} ${s.output.id} ${f.key}`}>{s.lru.name.trim()} would send {s.revision.name} with {addressWords(s.bus).noun} <span className="mono">{f.frame.address ?? f.shared}</span> on {s.bus.name}, as does {f.clash}.</li>)}</ul>
          <p className="as-gap">{fixed.length < clashing.length && 'Give each LRU an address of its own below. '}{fixed.length > 0 && `${own.name} ${own.label} does not let an LRU set ${fixed.length < clashing.length ? 'every address' : 'its own address'}. Wire the LRUs to different buses${open.length ? ', or let each LRU set its own here' : ''}.`}</p>
          {open.length > 0 && was && <>
            <p className="as-gap">{permitText(keptDesign(base), was)}</p>
            <div className="row as-gap">{open.map((o) => <button key={o.id} type="button" className="btn" onClick={() => allow(o.id, true)}>Let each LRU set its own {nounOf(o.id)} for {nameOfOutput(o.id)}</button>)}</div>
          </>}
        </div>
      )}
      {permits.length > 0 && (
        <div className="callout">
          <p ref={line} tabIndex={-1}>{own.name} {own.label} lets each LRU set its own address for {list(permits.map((o) => nameOfOutput(o.id)))}. {was?.state === 'released' ? `Revision ${own.label} is new, and is made with the LRUs.` : 'The draft revision is changed with the LRUs.'}</p>
          <div className="row as-gap">{permits.map((o) => <button key={o.id} type="button" className="btn" onClick={() => allow(o.id, false)}>Do not allow it for {nameOfOutput(o.id)}</button>)}</div>
        </div>
      )}
    </>
  );
}

function Output({ base, at, draft, edit, editLru, problems, lru: l, name, output: o, sent }: StepProps & { lru: LruForm; name: string; output: InterfaceOutput; sent: Sent[] }) {
  const form = sendOf(l, o.id);
  const set = (part: Partial<SendForm>) => editLru(l.id, (x) => ({ ...x, sends: { ...x.sends, [o.id]: { ...sendOf(x, o.id), ...part } } }));
  const revision = definitionRevision(at.d, o.definition);
  const title = revision?.name ?? o.id;
  const on = isSent(l, o);
  const can = portsFor(at, l, o);
  const used = portsUsed(at, l, o);
  const mine = sent.filter((s) => s.lru === l && s.output === o);
  const choices = readersFor(at, draft, sent, l, o);
  const portsAt = (key: string) => newPortsAt(at, draft, form.readers, key);
  const lacks = (c: Choice) => lacking(at, draft, sent, l, o, c.key);
  const deviceOf = (c: Choice) => deviceName(at.d, c.key.split(' ')[0]);
  const missing = missingPorts(at, draft, sent);
  const portProblems = installProblems(base, draft)[3];
  const encodingName = (id: string) => {
    const i = revision?.encodings.findIndex((e) => e.id === id) ?? 0;
    const e = revision?.encodings[i];
    return e?.name ?? `Encoding ${i + 1}, ${e?.frames.length === 1 ? '1 frame' : `${e?.frames.length} frames`}`;
  };
  return (
    <section className="as-route" aria-label={`${title} from ${name}`}>
      <div className="as-route-head"><h3>{title}</h3><span className="muted">{revision?.label}{o.required ? '' : ', optional'}</span></div>
      {!o.required && <Check field={lruField(l, `on-${o.id}`)} checked={on} onChange={(x) => set({ on: x })}>{name} sends this</Check>}
      {on && <>
        {!can.length && <p className="warn">No port for it is wired: {list(o.ports)}. The message is made, but it is not sent on any bus.</p>}
        {can.length > 0 && (
          <fieldset>
            <legend>Sent through</legend>
            <div className="row">
              {can.map((id) => {
                const bus = at.bus(l.wires[id])!;
                const fit = fittingEncodings(at, o, bus);
                return (
                  <div key={id} className="stack" style={{ gap: 4 }}>
                    <Check field={lruField(l, `port-${o.id}-${id}`)} checked={used.includes(id)} onChange={(x) => set({ ports: withPort(at, l, o, id, x) })}>
                      {id}, {bus.name}{!fit.length && <span className="warn">: no packing for {bus.protocol}</span>}
                    </Check>
                    {used.includes(id) && fit.length > 1 && (
                      <Pick field={lruField(l, `encoding-${o.id}-${id}`)} label={`Encoding on ${id}`} value={encodingFor(at, l, o, id)} problems={problems} onChange={(x) => set({ encodings: { ...form.encodings, [id]: x } })}>
                        {fit.map((e) => <option key={e.id} value={e.id}>{encodingName(e.id)}</option>)}
                      </Pick>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
        )}
        {mine.map((s) => (
          <div key={s.port} className="as-form">
            {s.frames.map((f, i) => {
              const where = `${s.port} on ${s.bus.name}${s.frames.length > 1 ? `, ${f.frame.label ?? `frame ${i + 1}`}` : ''}`;
              const { noun, title: heading } = addressWords(s.bus);
              const rate = `${f.frame.rateHz} Hz`;
              if (!s.canSet) return <p key={f.key} style={{ fontSize: 13 }}>{where}: {noun} <span className="mono">{f.shared ?? 'not set'}</span>, {rate} (from {title} {s.revision.label})</p>;
              return (
                <div key={f.key} className="stack" style={{ gap: 6 }}>
                  <Text
                    field={lruField(l, f.key)} label={`${heading}, ${where}`} value={form.addresses[f.key] ?? ''} placeholder={f.shared} problems={problems}
                    onChange={(v) => set({ addresses: { ...form.addresses, [f.key]: v } })} hint={f.clash ? <span className="warn">Also used by {f.clash}</span> : `${rate}. Blank is ${f.shared ?? 'not set'}, from ${title} ${s.revision.label}`}
                  />
                  {f.free && <div><button type="button" className="btn" aria-label={`Use ${f.free} for ${title} from ${name}`} onClick={() => set({ addresses: { ...form.addresses, [f.key]: f.free! } })}>Use {f.free}</button></div>}
                </div>
              );
            })}
          </div>
        ))}
        <Readers
          choices={choices.map((c) => ({ ...c, wires: c.wires.filter((w) => !toldByPort(at, portsAt(c.key), w)) }))}
          chosen={form.readers} title={title} name={name} field={(key) => lruField(l, `reader-${o.id}-${key}`)}
          onChange={(readers) => edit((d) => withReaders(d, l.id, o.id, readers))} onAlike={(keys) => edit((d) => withAlike(base, d, l.id, o.id, keys))}
          // A free port is taken without being asked, so that leaving it is kept too.
          onWire={(w, on) => edit((d) => ({ ...d, also: { ...d.also, [wireKey(w)]: on ? w.bus : `!${w.bus}` } }))}
          mended={(c) => lacks(c).some((x) => !x.why)}
          more={(c) => <>
            {portsAt(c.key).map((e) => (
              <NewPortLine
                key={portField(e)} project={at.p} device={deviceOf(c)} typeId={e.typeId} port={e.port} bus={at.bus(e.forBus?.id)?.name ?? ''} field={portField(e)} directions={['Receive', 'Bidirectional']} also={inputsText(at.p, e.inputs)}
                problem={portProblems.find((x) => x.field === portField(e))?.text}
                onChange={(part) => edit((d) => changePort(d, e, part))} onTakeBack={() => edit((d) => takeBack(base, d, e))}
              />
            ))}
            {/* Where the delivery itself says which port it needs, nothing is said twice. */}
            {lacks(c).filter((x) => !x.why || !c.detail).map((x) => (x.why ? <p key={x.bus.id} className={c.reached ? 'muted' : 'warn'}>{x.name} has no free port for {x.bus.name}. {x.why}</p>
              : <button key={x.bus.id} type="button" className="btn" aria-label={x.port ? undefined : `Add ${aPort(x.bus.protocol)} for ${x.bus.name} to ${x.name}`} onClick={() => edit((d) => withNewPorts(base, d, (m) => m.device === x.device && m.bus.id === x.bus.id))}>{x.port ? `Let ${c.label} arrive at ${x.port}` : `Add ${aPort(x.bus.protocol)} for ${x.bus.name}`}</button>))}
          </>}
          end={missing.length > 1 && <button type="button" className="btn" onClick={() => edit((d) => withNewPorts(base, d))}>Add {missing.length > 2 ? `all ${missing.length}` : 'both'} missing ports</button>}
          rest={without(at, choices)}
        />
      </>}
    </section>
  );
}

/** LRUs the message reaches come first, then those on its bus that take it at another port, each with the reason. The others are there for wiring that is still to come. */
export function Readers({ choices, chosen, title, name, field, onChange, onAlike, onWire, mended, more, end, rest = [] }: {
  choices: Choice[]; chosen: string[]; title: string; name: string; field: (key: string) => string; onChange: (readers: string[]) => void;
  /** The button that chooses the rest of a kind. Not given: they are only chosen. */
  onAlike?: (more: string[]) => void;
  /** Where the draft can wire a port of a reader as well. */
  onWire?: (wire: Choice['wires'][number], on: boolean) => void;
  /** What else is said under a reader that is chosen. */
  more?: (c: Choice) => ReactNode;
  /** `more` offers what delivers it, so that it is not said besides that it cannot be delivered. */
  mended?: (c: Choice) => boolean;
  /** Below all of them. */
  end?: ReactNode;
  /** LRUs that are not among the choices, as no input of them takes it. */
  rest?: string[];
}) {
  const box = (c: Choice) => (
    <div key={c.key}>
      <Check field={field(c.key)} checked={chosen.includes(c.key)} onChange={(on) => onChange(toggled(chosen, c.key, on))}>{c.label}{c.why && <>: <span className="warn">{c.why}</span></>}</Check>
      {chosen.includes(c.key) && (
        <div className="as-gap stack" style={{ marginLeft: 24, gap: 8 }}>
          {!c.reached && !mended?.(c) && <p className="warn">It cannot be delivered. {c.detail ?? `${capital(c.why!)}.`}</p>}
          {onWire && c.wires.map((w) => <Check key={`${wireKey(w)} ${w.bus}`} field={`${field(c.key)}-wire-${w.port}-${w.bus}`} checked={w.on} onChange={(on) => onWire(w, on)}>{w.text}</Check>)}
          {more?.(c)}
        </div>
      )}
    </div>
  );
  const [text, setText] = useState('');
  const find = text.trim().toLowerCase();
  const of = (place: Choice['place']) => choices.filter((c) => c.place === place && (!find || chosen.includes(c.key) || c.label.toLowerCase().includes(find)));
  const away = of('away');
  return (
    <fieldset aria-label={`Received by, ${title} from ${name}`}>
      <legend>Received by</legend>
      {!choices.some((c) => c.reached) && <p className="muted">{!choices.length ? 'No LRU can read it.' : 'As it is wired, it reaches no LRU that can read it.'}</p>}
      {choices.length > MANY && <input type="search" aria-label={`Find a receiver of ${title} from ${name}`} placeholder="Find an LRU" value={text} onChange={(e) => setText(e.target.value)} />}
      <div className="as-picks">{of('reached').map(box)}</div>
      <div className="as-picks">{of('port').map(box)}</div>
      {away.length > 0 && <details open={!!find || away.length === choices.length || away.some((c) => chosen.includes(c.key)) || undefined}><summary>LRUs that are not on its bus</summary><div className="as-picks">{away.map(box)}</div></details>}
      {alike(choices, chosen).map((x) => <div key={x.keys[0]} className="as-gap"><button type="button" className="btn" onClick={() => (onAlike ? onAlike(x.keys) : onChange([...chosen, ...x.keys]))}>Also {x.input} of {list(x.lrus)}</button></div>)}
      {end && <div className="as-gap">{end}</div>}
      {rest.length > 0 && <details className="as-gap"><summary>{plural(rest.length, 'LRU')} without a free need that accepts {title}</summary><p style={{ fontSize: 13 }}>{list(rest)}</p></details>}
    </fieldset>
  );
}
