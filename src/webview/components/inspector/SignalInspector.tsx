import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isAnalogDelay } from '../../../core/delayView';
import { NEEDS, summaryOf } from '../../../core/delivered';
import { encodingOf, rangeText, rateText } from '../../../core/fieldDetails';
import { fieldKey, frameItems, isPlaced, itemSignals } from '../../lib/frameSelection';
import { frameAddress } from '../../../core/frames';
import { position } from '../../../core/layout';
import { isNumeric, type SignalForm } from '../../../core/newSignal';
import { findingsOfSignal } from '../../lib/recordFindings';
import { webAddress } from '../../../core/requirementLinks';
import { signalRequirements } from '../../../core/requirements';
import { Go } from '../../lib/router';
import { selectSignal } from '../../lib/selection';
import { busByName, busScreen, list, plural, signalById } from '../../../core/routing';
import { calledWithSource, isShared, definitionKey, messageText, messageTexts, realizationText } from '../../../core/sources';
import { carriedBy, chosenPlace, pathTo, reachOf, type Carried, type Chosen, type Reach } from '../../../core/signalPlaces';
import { missingParts } from '../../../core/targets';
import { inPanel, leaving } from '../../lib/openEdits';
import { useProject } from '../../model/store';
import type { Project, Requirement, Signal } from '../../../core/model/types';
import { FastestChange } from '../logical/FastestChange';
import { SignalChange } from '../logical/SignalChange';
import { SignalEditor } from '../logical/SignalEditor';
import { ValidityPanel } from '../logical/ValidityPanel';
import { RichText } from '../RichText';
import { DelayOutcome } from '../timing/Status';
import { SentEditor } from '../values/SentEditor';
import { VerdictText } from '../values/ValueRows';
import { Findings } from './Findings';
import type { InspectorProps } from './Inspector';
import { Facts, Gone, Mark, Section, type Fact } from './parts';
import { Editing } from '../readOnly/Editing';

const ms = (n: number) => `${Number(n.toFixed(3))} ms`;
const COMPUTED = <Mark kind="computed" title="Worked out by the workbench from the values it rests on" />;
const fromMessage = (names: string) => <Mark kind="inherited" from={names} title={`Set for ${names}, and so for every signal in it`} />;

/** A signal, looked at without leaving the list. What is needed of it comes first, then each place it is sent and what that place makes of it. */
export function SignalInspector({ id, path }: InspectorProps) {
  const { project: p } = useProject();
  const s = signalById(p, id);
  const carried = useMemo(() => (s ? carriedBy(p, s) : []), [p, s]);
  /** Places where a change of what is sent is open. They stay when another place is chosen. */
  const [held, setHeld] = useState<readonly string[]>([]);
  const hold = useCallback((key: string, open: boolean) => setHeld((was) => (open ? [...was.filter((k) => k !== key), key] : was.filter((k) => k !== key))), []);
  if (!s) {
    return <Gone id={id} what="signal" onClear={() => selectSignal(undefined)} />;
  }
  const missing = missingParts(p, { screen: 'signals', target: { signal: id, ...path } });
  const chosen = missing.some((x) => x.kind !== 'device') ? undefined : chosenPlace(carried, path);
  const [status, tone] = s.retiredBy ? ['Retired', 'warn'] : carried.length ? ['In use', 'ok'] : ['Unused', 'warn'];
  const drawn = carried.flatMap((c) => c.places.map((place): Chosen => ({ carried: c, place, only: false }))).filter((x) => held.includes(x.place.key) || x.place.key === chosen?.place.key);
  const names = list(messageTexts(p, carried.map((c) => c.message)));

  return (
    <>
      <div>
        <h2 tabIndex={-1}>{s.name}</h2>
        <p><span className="mono">{s.id}</span> · <span className={tone}>{status}</span></p>
        {s.retiredBy && <p className="warn">Replaced by <button type="button" className="sig-link" onClick={() => selectSignal({ signal: s.retiredBy })}>{s.retiredBy}</button>.</p>}
        <p><Go to="signals" param={s.id}>Open the signal page</Go></p>
      </div>
      {s.description && <RichText source={s.description} />}

      <Section title="What is needed" note="Logical layer">
        <Facts of={needs(s)} />
        <SignalEditor signal={s} onMoved={(to) => selectSignal(to ? { signal: to } : undefined)} />
      </Section>

      <Section title="Publishers and receivers" note={carried.length ? fromMessage(carried.length > 1 ? 'each message' : names) : undefined}>
        {carried.length === 0 && <p className="warn">No message carries this signal, so nobody publishes or receives it.</p>}
        {carried.map((c) => <Roles key={c.message.id} of={c} />)}
      </Section>

      <Section title="Where it is sent" note="Physical layer">
        {missing.length > 0 && (
          <div className="callout warn" role="status">
            {missing.map((x) => x.text).join(' ')} <button type="button" className="sig-link" onClick={() => selectSignal({ signal: s.id })}>Show every place again</button>
          </div>
        )}
        <Places signal={s} carried={carried} chosen={chosen} />
      </Section>
      {drawn.filter((x) => x.place.key !== chosen?.place.key).map((x) => (
        <div key={x.place.key} className="callout warn">
          You have an unfinished change of what is sent on <strong>{x.place.at}</strong>. <button type="button" className="sig-link" onClick={() => selectSignal(pathTo(s, x.carried, x.place))}>Go on with it</button>
        </div>
      ))}
      {drawn.map((x) => (
        <div key={x.place.key} className="inspector-held" hidden={x.place.key !== chosen?.place.key}>
          <Place signal={s} chosen={x} shown={x.place.key === chosen?.place.key} receiver={missing.length ? undefined : path.receiver} onHold={hold} />
        </div>
      ))}

      <Requirements project={p} signal={s} carried={carried} />
      <Findings id={s.id} what="signal" of={findingsOfSignal} />
      <ValidityPanel signal={s} />
    </>
  );
}

function needs(s: Signal): Fact[] {
  const numeric = isNumeric(s.type);
  const of = (key: string) => NEEDS.find((n) => n.key === key)!.of(s);
  return [
    { label: 'Permanent ID', value: <span className="mono">{s.id}</span> },
    { label: 'Type', value: s.type },
    ...(numeric ? [{ label: 'Unit', value: s.unit, absent: 'None stated' }] : []),
    { label: 'Required range', value: rangeText(s) },
    ...(numeric ? [{ label: 'Required resolution', value: of('resolution') }, { label: 'Accuracy', value: of('accuracy') }] : []),
    { label: 'Required rate', value: rateText(s) },
    { label: 'Specified delay', value: of('latency') },
    { label: 'End-to-end limit', value: of('endToEnd'), optional: true },
    ...(numeric ? [{ label: 'Fastest change', value: <FastestChange signal={s} /> }] : []),
  ];
}

const Device = ({ name }: { name: string }) => <Go to="devices" param={name}>{name}</Go>;
const Devices = ({ names }: { names: string[] }) => <>{names.map((d, i) => <span key={d}>{i > 0 && ', '}<Device name={d} /></span>)}</>;

function Roles({ of: { message: m, publishers, subscribers, source, lost } }: { of: Carried }) {
  const { project: p } = useProject();
  return (
    <div className="inspector-message">
      <Go to="messages" param={m.id}>{messageText(p, m)}</Go>
      <Facts of={[
        { label: publishers.length > 1 ? 'Publishers' : 'Publisher', value: publishers.length ? <Devices names={publishers} /> : undefined, absent: 'No publisher', below: publishers.length > 1 && <span className="error">It needs exactly one. Keep one on <Go to="routing" param={m.id}>Routing</Go>.</span> },
        { label: 'Receivers', value: subscribers.length ? <Devices names={subscribers} /> : undefined, absent: 'No receiver', below: source !== undefined && lost.length > 0 && <span className="error">Not delivered to {list(lost)}. See <Go to="routing" param={m.id}>Routing</Go>.</span> },
      ]} />
    </div>
  );
}

/** Every frame and channel that holds the signal, to choose from. None is taken for granted while there are several. */
function Places({ signal: s, carried, chosen }: { signal: Signal; carried: Carried[]; chosen?: Chosen }) {
  const { project: p } = useProject();
  if (!carried.length) return <p className="muted">Nowhere, as no message carries it.</p>;
  const count = carried.reduce((n, c) => n + c.places.length, 0);
  const from = new Set(carried.flatMap((c) => c.publishers)).size;
  return (
    <>
      {count > 1 && !chosen && <p className="secondary">{`${plural(count, 'place')}${from > 1 ? ` and ${from} publishers` : ''}. Choose one for its encoding and delay.`}</p>}
      <ul className="inspector-places" aria-label={`Places ${s.name} is sent`}>
        {carried.map((c) => (
          <li key={c.message.id}>
            <p>{c.message.name} <span className="muted">from {list(c.publishers) || 'nobody'}</span></p>
            {c.places.map((d) => {
              const on = chosen?.place.key === d.key && chosen.carried.message.id === c.message.id;
              const { frame: f, realization: r } = d;
              const item = f && frameItems(f.layout, [s.id]).find((x) => itemSignals(x).includes(s.id));
              const e = f?.layout && item && 'field' in item ? encodingOf(f.layout, item, s, busByName(p, r.bus)) : undefined;
              const got = summaryOf([{ ...d, realization: { ...r, example: false } }]);
              const known = [item && isPlaced(item) && f?.layout ? position(f.layout, item) : undefined, e?.rawType, e?.scale].filter(Boolean).join(' · ');
              return (
                <button key={d.key} type="button" className="inspector-place" aria-pressed={on} onClick={() => selectSignal(on && !chosen.only ? { signal: s.id } : pathTo(s, c, d))}>
                  <strong>{d.at}{r.example ? ' (example)' : ''}</strong> <span className="mono muted">{d.key}</span>
                  <span>{known || (d.channel ? 'Analog channel' : <span className="warn">No encoding recorded</span>)}{f ? ` · ${f.rateHz} Hz` : ''}</span>
                  {got.verdict !== 'meets' && !r.example && <span className={got.verdict === 'fails' ? 'error' : 'warn'}>{got.text}</span>}
                </button>
              );
            })}
            {c.without.map((r) => <p key={r.id} className="warn">{realizationText(p, r)}: no frame carries this signal.</p>)}
            {!c.places.length && !c.without.length && <p className="warn">Not on a bus.</p>}
          </li>
        ))}
      </ul>
    </>
  );
}

/** One frame or channel: how it encodes the signal, held against what is needed, and when it arrives. */
function Place({ signal: s, chosen, shown, receiver, onHold }: { signal: Signal; chosen: Chosen; shown: boolean; receiver?: string; onHold: (key: string, open: boolean) => void }) {
  const { project: p } = useProject();
  const [changing, setChanging] = useState<{ need?: Partial<SignalForm> }>();
  const { carried, place: d } = chosen;
  const open = !!changing;
  useEffect(() => {
    if (!open) return;
    onHold(d.key, true);
    return () => onHold(d.key, false);
  }, [open, d.key, onHold]);
  const { realization: r, frame: f, channel } = d;
  const item = f && frameItems(f.layout, [s.id]).find((x) => itemSignals(x).includes(s.id));
  const layout = f?.layout;
  const e = layout && item && 'field' in item ? encodingOf(layout, item, s, busByName(p, r.bus)) : undefined;
  const field = layout && item && 'field' in item ? fieldKey(layout, item.field) : undefined;
  const close = () => setChanging(undefined);
  return (
    <>
      <Section title={`Encoding on ${d.at}`} note={r.example ? 'Example, not part of the design' : r.id}>
        {f && (
          <Facts of={[
            { label: 'Frame ID', value: frameAddress(busByName(p, r.bus), f) },
            { label: 'Position', value: layout && item && isPlaced(item) ? position(layout, item) : undefined, absent: 'Not placed in a layout' },
            { label: 'Raw type', value: e?.rawType, absent: 'Not known' },
            { label: 'Scale', value: e?.scale, absent: 'Not known' },
            { label: 'Offset', value: e?.offset, absent: 'Not known' },
            ...(e?.order ? [{ label: 'Byte order', value: e.order.text, absent: 'Not known' }] : []),
            ...(e?.codes ? [{ label: 'Codes with no value', value: e.codes }] : []),
          ]} />
        )}
        <Facts of={d.rows.map((row): Fact => ({
          label: row.label, value: row.sent, absent: 'Not known', below: <VerdictText row={row} />,
          // The rate is entered for the frame. The others follow from the encoding.
          mark: row.key === 'rate' ? (channel ? undefined : <Mark kind="inherited" from="the frame" title="Set for the frame, and so for every signal in it" />) : COMPUTED,
        }))} />
        <div className="row">
          <Editing>{f && item && <button type="button" className="btn" aria-expanded={!!changing} onClick={() => leaving(() => setChanging(changing ? undefined : {}), inPanel('sent'), inPanel('signal'))}>Change what is sent</button>}</Editing>
          {f ? <Go to="messages" param={carried.message.id} target={{ realization: r.id, frame: f.id, ...(field ? { field } : {}), signal: s.id }}>Open the frame in Messages</Go>
            : <Go to="analog" param={r.bus} target={{ realization: r.id, channel: channel!.id }}>Open the analog channel</Go>}
          <Go to={busScreen(p, r.bus)} param={r.bus}>Open {r.bus}</Go>
        </div>
        {changing && f && !changing.need && <SentEditor signal={s} realization={r} frame={f} at={d.at} onClose={close} onApplied={close} onNeed={(need) => setChanging({ need })} />}
        {changing?.need && <SignalChange signal={s} carried={changing.need} onClose={close} onDone={(to) => { close(); if (to !== s.id) selectSignal({ signal: to }); }} />}
      </Section>
      {shown && !r.example && <Arrival signal={s} chosen={chosen} receiver={receiver} />}
    </>
  );
}

/** The delay to each receiver in this place. One is looked at in full, chosen unless there is no other. */
function Arrival({ signal: s, chosen, receiver }: { signal: Signal; chosen: Chosen; receiver?: string }) {
  const { project: p } = useProject();
  const reach = useMemo(() => reachOf(p, s, chosen), [p, s, chosen]);
  const { carried, place } = chosen;
  const lost = carried.subscribers.filter((d) => !reach.some((x) => x.receiver === d));
  const to = reach.find((x) => x.receiver === receiver) ?? (reach.length === 1 && !receiver ? reach[0] : undefined);
  return (
    <Section title="Delay to each receiver" note={COMPUTED}>
      {reach.length === 0 && <p className="warn">No receiver on {place.realization.bus}.</p>}
      {lost.length > 0 && <p className="warn">Not reached on {place.realization.bus}: {list(lost)}.</p>}
      {reach.length > 1 && !to && <p className="secondary">Choose a receiver for the parts of its delay.</p>}
      <ul className="inspector-places" aria-label="Receivers">
        {reach.map((x) => (
          <li key={x.receiver}>
            <button type="button" className="inspector-place" aria-pressed={x === to} onClick={() => selectSignal({ ...pathTo(s, carried, place), ...(x.receiver === receiver ? {} : { receiver: x.device?.uid ?? x.receiver }) })}>
              <strong>{x.receiver}</strong>
              {x.delay ? <DelayOutcome outcome={x.delay} /> : <span className="warn">{x.why ?? 'Not worked out.'}</span>}
            </button>
          </li>
        ))}
      </ul>
      {to && <Parts signal={s} chosen={chosen} to={to} />}
    </Section>
  );
}

function Parts({ signal: s, chosen: { carried, place }, to }: { signal: Signal; chosen: Chosen; to: Reach }) {
  const { delay: d, device } = to;
  const analog = d && isAnalogDelay(d);
  const facts: Fact[] = [
    { label: 'Specified delay', value: s.latencyMs === undefined ? undefined : ms(s.latencyMs) },
    ...(d && !analog ? [
      { label: 'Wait for the bus, slowest', value: d.accessMs && ms(d.accessMs.worst), absent: 'No limit', mark: COMPUTED },
      { label: 'Transmission Time', value: ms(d.frameMs), mark: COMPUTED },
    ] : []),
    { label: `Sample rate of ${to.receiver}`, value: device?.sampling?.rateHz === undefined ? undefined : `${device.sampling.rateHz} Hz`, mark: <Mark kind="inherited" from={to.receiver} title={`Set for ${to.receiver}, and so for everything it receives`} /> },
    { label: 'Nominal delay', value: d?.nominalMs === undefined ? undefined : ms(d.nominalMs), absent: 'Not known', mark: COMPUTED },
    { label: 'Slowest delay', value: d?.worstMs === undefined ? undefined : ms(d.worstMs), absent: 'Not known', mark: COMPUTED },
    { label: 'End-to-end limit', value: s.endToEndMs === undefined ? undefined : ms(s.endToEndMs), optional: true },
  ];
  return (
    <>
      <Facts of={facts} />
      {d && d.missing.length > 0 && <p className="warn">Missing: {d.missing.join('; ')}.</p>}
      <div className="row">
        <Go to="timing" param={s.id} target={{ realization: place.realization.id, ...(place.frame ? { frame: place.frame.id } : { channel: place.channel!.id }), signal: s.id, receiver: to.receiver }}>Open in Timing</Go>
        <Go to="routing" param={carried.message.id} target={{ receiver: to.receiver }}>Open the route</Go>
        <Device name={to.receiver} />
      </div>
    </>
  );
}

function Requirements({ project: p, signal: s, carried }: { project: Project; signal: Signal; carried: Carried[] }) {
  const made = useMemo(() => signalRequirements(p, s.id), [p, s.id]);
  const open = made.filter((r) => r.tbd).length;
  const line = (r: Requirement, key: string, mark?: ReactNode) => {
    const url = webAddress(r.url);
    return <li key={key}>{url ? <a className="mono" href={url} target="_blank" rel="noopener noreferrer" title={url}>{r.id}</a> : <span className="mono">{r.id}</span>} {r.title} {mark}</li>;
  };
  // What is linked to a definition is linked for every LRU that sends it.
  const own = s.requirements ?? [];
  const once = carried.filter((c, i) => carried.findIndex((x) => definitionKey(p, x.message.id) === definitionKey(p, c.message.id)) === i);
  const inherited = once.flatMap((c) => c.message.requirements.map((r, i) => line(r, `${c.message.id} ${i}`, fromMessage(isShared(p, c.message.id) ? c.message.name : calledWithSource(p, c.message)))));
  return (
    <Section title="Requirements">
      {own.length + inherited.length === 0 ? <p className="warn">No requirement linked.</p> : <ul className="inspector-list" aria-label="Linked requirements">{own.map((r, i) => line(r, String(i)))}{inherited}</ul>}
      {made.length > 0 && <p><Go to="requirements" param={s.id}>{plural(made.length, 'generated requirement')}</Go>{open ? <span className="warn">, {open} incomplete</span> : null} {COMPUTED}</p>}
      {once.map((c) => <p key={c.message.id}><Go to="messages" param={c.message.id}>Link one to {isShared(p, c.message.id) ? c.message.name : calledWithSource(p, c.message)}</Go></p>)}
    </Section>
  );
}
