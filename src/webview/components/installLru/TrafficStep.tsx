import { useMemo } from 'react';
import { isSent, lruField, nameOf, portsFor, portsUsed, readersFor, sendOf, sentBy, sourcesFor, wireKey, type Choice, type LruForm, type SendForm, type Sent } from '../../lib/installLru';
import type { InterfaceOutput } from '../../lib/instances/types';
import { definitionRevision } from '../../lib/instances/values';
import { addressWords } from '../../lib/protocols';
import { list } from '../../lib/routing';
import { Check, Pick, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './InstallLru';

const capital = (x: string) => x[0].toUpperCase() + x.slice(1);
const toggled = (all: string[], x: string, on: boolean) => (on ? [...all, x] : all.filter((y) => y !== x));

export function TrafficStep(props: StepProps) {
  const { at, draft, editLru, problems } = props;
  const sent = useMemo(() => sentBy(at, draft), [at, draft]);
  return (
    <div className="as-body">
      <div className="as-main">
        <Clashes sent={sent} interfaceName={at.own ? `${at.own.name} ${at.own.label}` : ''} />
        {draft.lrus.map((l, i) => (
          <Panel key={l.id} title={nameOf(l, i)} note={draft.group.trim() && `${draft.group.trim()}, channel ${l.channel.trim()}`}>
            <h3>Sends</h3>
            {!at.own?.outputs.length && <p className="muted">Nothing.</p>}
            {at.own?.outputs.map((o) => <Output key={o.id} {...props} lru={l} name={nameOf(l, i)} output={o} sent={sent} />)}
            <h3 className="as-gap">Reads</h3>
            {!at.own?.inputs.length && <p className="muted">Nothing.</p>}
            <div className="as-form">
              {at.own?.inputs.map((input) => {
                const choices = sourcesFor(at, draft, sent, l, input);
                const chosen = l.sources[input.id] ?? '';
                const far = choices.find((c) => c.key === chosen && !c.reached);
                return (
                  <Pick
                    key={input.id} field={lruField(l, `source-${input.id}`)} label={`Source of ${input.name}${input.required ? '' : ', optional'}`} value={chosen} problems={problems}
                    onChange={(source) => editLru(l.id, (x) => ({ ...x, sources: { ...x.sources, [input.id]: source } }))}
                    hint={!choices.length ? 'No LRU sends a message that it accepts' : far ? <span className="warn">It cannot be delivered. {far.detail ?? `${capital(far.why!)}.`}</span> : !chosen && input.required ? <span className="warn">Required. It is an error until it has a source</span> : undefined}
                  >
                    <option value="">{input.required ? 'Not assigned' : 'Not used'}</option>
                    {choices.map((c) => <option key={c.key} value={c.key}>{c.text}</option>)}
                  </Pick>
                );
              })}
            </div>
          </Panel>
        ))}
      </div>
    </div>
  );
}

/** Addresses that two frames on one bus would have, and what can be done about it. */
function Clashes({ sent, interfaceName }: { sent: Sent[]; interfaceName: string }) {
  const clashing = sent.flatMap((s) => s.frames.filter((f) => f.clash).map((f) => ({ s, f })));
  if (!clashing.length) return null;
  const fixed = clashing.filter(({ s }) => !s.canSet);
  return (
    <div className="callout warn" role="status">
      <strong>{clashing.length === 1 ? 'An address is used twice on one bus' : 'Addresses are used twice on one bus'}</strong>
      <ul className="as-list">{clashing.map(({ s, f }) => <li key={`${s.lru.id} ${s.output.id} ${f.key}`}>{s.lru.name.trim()} would send {s.revision.name} with {addressWords(s.bus).noun} <span className="mono">{f.frame.address ?? f.shared}</span> on {s.bus.name}, as does {f.clash}.</li>)}</ul>
      <p className="as-gap">{fixed.length < clashing.length && 'Give each LRU an address of its own below. '}{fixed.length > 0 && `${interfaceName} does not let an LRU set ${fixed.length < clashing.length ? 'every address' : 'its own address'}. Wire the LRUs to different buses, or make a new revision of the interface that permits it and install from that.`}</p>
    </div>
  );
}

function Output({ at, draft, edit, editLru, problems, lru: l, name, output: o, sent }: StepProps & { lru: LruForm; name: string; output: InterfaceOutput; sent: Sent[] }) {
  const form = sendOf(l, o.id);
  const set = (part: Partial<SendForm>) => editLru(l.id, (x) => ({ ...x, sends: { ...x.sends, [o.id]: { ...sendOf(x, o.id), ...part } } }));
  const revision = definitionRevision(at.d, o.definition);
  const title = revision?.name ?? o.id;
  const on = isSent(l, o);
  const can = portsFor(at, l, o);
  const used = portsUsed(at, l, o);
  const mine = sent.filter((s) => s.lru === l && s.output === o);
  const encodings = o.encodings.flatMap((id) => revision?.encodings.find((e) => e.id === id) ?? []);
  return (
    <section className="as-route" aria-label={`${title} from ${name}`}>
      <div className="as-route-head"><h3>{title}</h3><span className="muted">{revision?.label}{o.required ? '' : ', optional'}</span></div>
      {!o.required && <Check field={lruField(l, `on-${o.id}`)} checked={on} onChange={(x) => set({ on: x })}>{name} sends this</Check>}
      {on && <>
        {!can.length && <p className="warn">No port for it is wired: {list(o.ports)}. The message is made, but it is not sent on any bus.</p>}
        {can.length > 1 && (
          <fieldset>
            <legend>Sent through</legend>
            <div className="row">{can.map((id) => <Check key={id} field={lruField(l, `port-${o.id}-${id}`)} checked={used.includes(id)} onChange={(x) => set({ ports: toggled(used, id, x) })}>{id}, {at.bus(l.wires[id])?.name}</Check>)}</div>
          </fieldset>
        )}
        {encodings.length > 1 && (
          <div className="as-form"><Pick field={lruField(l, `encoding-${o.id}`)} label="Encoding" value={form.encoding ?? o.encodings[0]} problems={problems} onChange={(encoding) => set({ encoding })}>{encodings.map((e, i) => <option key={e.id} value={e.id}>{e.name ?? `Encoding ${i + 1}, ${e.frames.length === 1 ? '1 frame' : `${e.frames.length} frames`}`}</option>)}</Pick></div>
        )}
        {mine.map((s) => (
          <div key={s.port} className="as-form">
            {s.frames.map((f, i) => {
              const where = `${s.port} on ${s.bus.name}${s.frames.length > 1 ? `, ${f.frame.label ?? `frame ${i + 1}`}` : ''}`;
              const { noun, title: heading } = addressWords(s.bus);
              const rate = `${f.frame.rateHz} Hz`;
              if (!s.canSet) return <p key={f.key} style={{ fontSize: 13 }}>{where}: {noun} <span className="mono">{f.shared ?? 'not set'}</span>, {rate}, both from {title} {s.revision.label}</p>;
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
          choices={readersFor(at, draft, sent, l, o)} chosen={form.readers} title={title} name={name} field={(key) => lruField(l, `reader-${o.id}-${key}`)} onChange={(readers) => set({ readers })}
          onWire={(w, on) => edit((d) => { const { [wireKey(w)]: _was, ...also } = d.also ?? {}; return { ...d, also: on ? { ...also, [wireKey(w)]: w.bus } : also }; })}
        />
      </>}
    </section>
  );
}

/** LRUs the message reaches come first, then those on its bus that take it at another port, each with the reason. The others are there for wiring that is still to come. */
export function Readers({ choices, chosen, title, name, field, onChange, onWire }: {
  choices: Choice[]; chosen: string[]; title: string; name: string; field: (key: string) => string; onChange: (readers: string[]) => void;
  /** Where the draft can wire a port of a reader as well. */
  onWire?: (wire: Choice['wires'][number], on: boolean) => void;
}) {
  const box = (c: Choice) => (
    <div key={c.key}>
      <Check field={field(c.key)} checked={chosen.includes(c.key)} onChange={(on) => onChange(toggled(chosen, c.key, on))}>{c.label}{c.why && <>: <span className="warn">{c.why}</span></>}</Check>
      {chosen.includes(c.key) && (
        <div className="as-gap" style={{ marginLeft: 24 }}>
          {!c.reached && <p className="warn">It cannot be delivered. {c.detail ?? `${capital(c.why!)}.`}</p>}
          {onWire && c.wires.map((w) => <Check key={`${wireKey(w)} ${w.bus}`} field={`${field(c.key)}-wire-${w.port}-${w.bus}`} checked={w.on} onChange={(on) => onWire(w, on)}>{w.text}</Check>)}
        </div>
      )}
    </div>
  );
  const of = (place: Choice['place']) => choices.filter((c) => c.place === place);
  const away = of('away');
  return (
    <fieldset aria-label={`Received by, ${title} from ${name}`}>
      <legend>Received by</legend>
      {!choices.some((c) => c.reached) && <p className="muted">{!choices.length ? 'No LRU has a free input that accepts it.' : 'As it is wired, it reaches no LRU that can read it.'}</p>}
      <div className="as-picks">{of('reached').map(box)}</div>
      <div className="as-picks">{of('port').map(box)}</div>
      {away.length > 0 && <details open={away.some((c) => chosen.includes(c.key)) || undefined}><summary>LRUs that are not on its bus</summary><div className="as-picks">{away.map(box)}</div></details>}
    </fieldset>
  );
}
