import { useNamesAfterEdit } from '../components/bindings/BindingEffect';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { ScreenProps } from '../App';
import { AddAnalogLink } from '../components/analog/AddAnalogLink';
import { AnalogTerms } from '../components/analog/AnalogDelayDetail';
import '../components/analog/analog.css';
import { BudgetPanel, FilterPanel, ReadingPanel, TransferPanel } from '../components/analog/AnalogPanels';
import { DeleteAnalog } from '../components/analog/DeleteAnalog';
import { ChannelTable } from '../components/analog/ChannelTable';
import { FieldForm, FieldGroups, NotStated, type Editing } from '../components/analog/FieldGroups';
import { PartHead } from '../components/hardware/PartHead';
import { useSetShared } from '../components/hardware/useSetShared';
import { Hint } from '../components/Hint';
import { Rename } from '../components/Rename';
import { ChipGroup, Level, Panel } from '../components/ui';
import { HINTS } from '../lib/hints';
import { endKind } from '../../core/analog';
import { analogChains, analogChecks } from '../../core/analogChecks';
import { analogDelay } from '../../core/analogDelay';
import {
  accuracyFixed, addAnalogLink, addChannel, addReceiver, channelFields, channelProblem, deleteAnalogLink, endFields, openReceivers, openSignals, receiverSide, removeChannel, removeReceiver, setAccuracy, setAnalogField, type AnalogField,
} from '../../core/analogEdit';
import { setBusDraft } from '../../core/busEdit';
import { channelsOf } from '../../core/analogPolicy';
import { carriesChannels } from '../../core/protocols';
import { rename } from '../../core/rename';
import { Go, navigate } from '../lib/router';
import { deviceById, messageById, plural, signalById } from '../../core/routing';
import { useProject } from '../model/store';
import type { AnalogChannel, Bus, Project, Realization } from '../../core/model/types';
import { calledWithSource } from '../../core/sources';
import { leaving } from '../lib/openEdits';
import { channelShared, endShared } from '../lib/hardware/analogShared';
import { hereOf } from '../lib/hardware/here';
import { Editing as MayEdit } from '../components/readOnly/Editing';

/** Starts afresh for each link followed and each data folder opened. */
export function Analog({ param, target }: ScreenProps) {
  const { session } = useProject();
  // Kept here, because a deletion leaves the address it was made at.
  const [done, setDone] = useState<Done>();
  return <AnalogScreen key={JSON.stringify([session, param, target])} param={param} target={target} done={done} setDone={setDone} />;
}

/** One edit, and what is said about it for as long as it is the last one. */
interface Done { text: string; project: Project }

interface Found {
  bus?: Bus;
  channel?: string;
  /** What the address asked for that is not there. */
  problem?: string;
}

/** What an address leads to. What it names and cannot be found is said, never replaced by something else. */
export function resolveAnalog(p: Project, param: string | undefined, target: ScreenProps['target']): Found {
  const links = p.buses.filter(carriesChannels);
  const wanted = target?.channel ?? (param && !p.buses.some((b) => b.name === param) ? param : undefined);
  if (wanted) {
    const r = p.realizations.find((x) => x.channels?.some((c) => c.id === wanted));
    const bus = links.find((b) => b.name === r?.bus);
    if (!r) return { problem: `Channel ${wanted} is not in the project.` };
    if (!bus) return { problem: `Channel ${wanted} is on ${r.bus}, which is not an analog link.` };
    const receiver = target?.receiver;
    const missing = receiver && !r.channels!.find((c) => c.id === wanted)!.receivers.some((e) => e.device === receiver);
    return { bus, channel: wanted, ...(missing ? { problem: `${receiver} has no receiver end on ${wanted}.` } : {}) };
  }
  if (param) {
    const bus = links.find((b) => b.name === param);
    if (!bus) return { problem: `${param} is not an analog link.` };
    const all = p.realizations.filter((r) => r.bus === bus.name).flatMap((r) => channelsOf(p, r));
    return { bus, ...(all.length === 1 ? { channel: all[0].id } : {}) };
  }
  return {};
}

function AnalogScreen({ param, target, done, setDone }: ScreenProps & { done?: Done; setDone: (done?: Done) => void }) {
  const { project: p, update } = useProject();
  const links = p.buses.filter(carriesChannels);
  const [picked, setPicked] = useState<{ bus?: string; channel?: string; field?: string; opens?: number }>();
  const [adding, setAdding] = useState(false);
  const said = done?.project === p ? done.text : '';
  const [names, watchNames] = useNamesAfterEdit(p);
  const apply = (change: (q: Project) => Project, text: string) => {
    const next = change(p);
    if (next === p) return;
    watchNames();
    update((q) => (q === p ? next : change(q)));
    setDone({ text, project: next });
  };
  /** What the question about deleting is about: a link, or one channel on it. */
  const [asking, setAsking] = useState<{ bus: string; channel?: string }>();
  const [renaming, setRenaming] = useState<string>();
  const opener = useRef<HTMLElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  // After a deletion or a rename the button that asked for it is gone.
  useEffect(() => { if (/^(Deleted|Renamed)/.test(said)) addButton.current?.focus(); }, [said]);
  const found = picked ? resolveAnalog(p, picked.bus, picked.channel ? { channel: picked.channel } : undefined) : resolveAnalog(p, param, target);
  const { bus } = found;
  const realizations = bus ? p.realizations.filter((r) => r.bus === bus.name) : [];
  const realization = realizations.find((r) => channelsOf(p, r).some((c) => c.id === found.channel));
  const channel = realization && channelsOf(p, realization).find((c) => c.id === found.channel);
  /** With a field its form is opened, each time it is asked for. */
  const pick = (name: string, id?: string, field?: string) => { setAsking(undefined); setRenaming(undefined); setPicked((was) => ({ bus: name, channel: id, ...(field ? { field, opens: (was?.opens ?? 0) + 1 } : {}) })); setDone(); };
  /** After a removal the address may name what has gone, so it is left behind. */
  const leave = (name?: string) => { setPicked({ bus: name }); if (param || target) navigate('analog', name); };

  // Undo can take away what the question is about, and choosing something else leaves it behind.
  const about = asking && asking.bus === bus?.name && (!asking.channel || asking.channel === channel?.id) ? asking : undefined;
  const ask = (e: MouseEvent<HTMLElement>, next: NonNullable<typeof asking>) => { opener.current = e.currentTarget; setDone(); setAsking(about && about.channel === next.channel ? undefined : next); };
  const confirm = () => {
    if (!about) return;
    apply((q) => (about.channel ? removeChannel(q, about.channel) : deleteAnalogLink(q, about.bus)), `Deleted ${about.channel ?? about.bus}. Undo brings it back.`);
    setAsking(undefined);
    leave(about.channel ? about.bus : undefined);
  };

  return (
    <>
      <div className="io-bar">
        <MayEdit><button ref={addButton} type="button" className="btn primary" aria-expanded={adding} onClick={() => leaving(() => setAdding(!adding), 'analog')}>Add analog link</button></MayEdit>
      </div>
      {adding && <AddAnalogLink project={p} onCancel={() => setAdding(false)} onCreate={(x) => { setAdding(false); pick(x.name.trim()); apply((q) => addAnalogLink(q, x), `Added ${x.name.trim()} as a provisional link. Its electrical figures are not stated yet.`); }} />}
      <p role="status" className={said ? 'secondary' : 'sr-only'} style={said ? { fontSize: 13, margin: 0 } : undefined}>{said}</p>
      {names}
      {found.problem && <p role="alert" className="callout warn">{found.problem} {found.channel ? 'The channel itself is shown.' : links.length ? 'Nothing was opened in its place. Choose a link.' : ''}</p>}
      {renaming && renaming === bus?.name && <Rename key={renaming} kind="buses" name={renaming} onCancel={() => setRenaming(undefined)} onRename={(name) => { apply((q) => rename(q, 'buses', renaming, name), `Renamed ${renaming} to ${name}.`); setRenaming(undefined); setPicked({ bus: name, channel: channel?.id }); }} />}
      {about && <DeleteAnalog key={`${about.bus}/${about.channel}`} project={p} {...about} onDelete={confirm} onCancel={() => { setAsking(undefined); (opener.current?.isConnected ? opener.current : addButton.current)?.focus(); }} />}
      {links.length > 0 && (
        <div className="cols">
          <div className="an-links" role="group" aria-label="Analog links">
            {links.map((b) => {
              const n = p.realizations.filter((r) => r.bus === b.name).reduce((k, r) => k + channelsOf(p, r).length, 0);
              return (
                <button key={b.name} type="button" className="an-link" aria-pressed={b.name === bus?.name} onClick={() => leaving(() => pick(b.name), 'field', 'rename')}>
                  <strong>{b.name}</strong><span className="secondary" style={{ fontSize: 13 }}>{plural(n, 'channel')}{b.draft ? ', provisional' : ''}</span>
                </button>
              );
            })}
          </div>
          <div className="an-main">
            {!bus ? <Panel><p className="muted">Choose a link to see its channels.</p></Panel> : (
              <Panel title={`Channels on ${bus.name}`} actions={<span className="row"><Go to="topology" param={bus.name} aria-label={`Show ${bus.name} on Topology`} style={{ fontSize: 13 }}>Show on Topology</Go><MayEdit><button type="button" className="btn" aria-label={`Rename link ${bus.name}`} aria-expanded={renaming === bus.name} onClick={() => leaving(() => { setDone(); setRenaming(renaming === bus.name ? undefined : bus.name); }, 'rename')}>Rename link</button><button type="button" className="btn danger" aria-label={`Delete link ${bus.name}`} aria-expanded={!!about && !about.channel} onClick={(e) => ask(e, { bus: bus.name })}>Delete link</button></MayEdit></span>}>
                {realizations.length ? <ChannelTable project={p} realizations={realizations} selected={channel?.id} onPick={(id, field) => leaving(() => pick(bus.name, id, field), 'rename', ...(field || id !== channel?.id ? ['field'] : []))} /> : (
                  <p className="muted">This link carries nothing.</p>
                )}
                {realizations.flatMap((r) => openSignals(p, r).map((s) => (
                  <div key={r.id + s.id} className="row" style={{ marginTop: 10 }}><span className="warn">No channel carries {s.name}.</span>{channelProblem(p, r) ? <span>{channelProblem(p, r)} <Go to="routing" param={r.messageId}>Open Routing</Go></span> : <MayEdit><button type="button" className="btn" onClick={() => update((q) => addChannel(q, r.id, s.id))}>Add a channel for {s.name}</button></MayEdit>}</div>
                )))}
              </Panel>
            )}
            {bus && !channel && realizations.length > 0 && <Panel><p className="muted">Choose a channel to see its ends, errors and delay.</p></Panel>}
            {bus && realization && channel && (
              <ChannelDetail key={`${channel.id}/${picked?.opens ?? 0}`} project={p} bus={bus} realization={realization} channel={channel} receiver={picked ? undefined : target?.receiver} field={picked ? picked.field : target?.field} onRemove={watchNames} deleting={about?.channel === channel.id} onDelete={(e) => ask(e, { bus: bus.name, channel: channel.id })} />
            )}
          </div>
        </div>
      )}
    </>
  );
}

const CLOSED = ['Filter', 'Faults', 'Errors'];
const ACCURACY: AnalogField = { key: 'accuracy', label: 'Accuracy', help: 'Largest allowed error at the receiver, plus or minus.', parts: [{ name: '', label: 'Accuracy', type: 'number', min: 0, above: true }] };

function ChannelDetail({ project: p, bus, realization: r, channel: c, receiver, field, deleting, onDelete, onRemove }: { onRemove: () => void; project: Project; bus: Bus; realization: Realization; channel: AnalogChannel; receiver?: string; field?: string; deleting: boolean; onDelete: (e: MouseEvent<HTMLElement>) => void }) {
  const { update } = useProject();
  const setShared = useSetShared();
  const from = useMemo(() => hereOf(p, { kind: 'analog', channel: c.id, side: 'source', device: c.source.device }), [p, c]);
  const into = useMemo(() => new Map(c.receivers.map((e) => [e.device, hereOf(p, { kind: 'analog', channel: c.id, side: 'receiver', device: e.device })])), [p, c]);
  const signal = signalById(p, c.signalId);
  const message = messageById(p, r.messageId);
  const [open, setOpen] = useState<string | undefined>(field);
  const [chosen, setChosen] = useState(receiver);
  /** Another field takes the place of the one that is open. */
  const show = (field: string) => { if (field !== open) leaving(() => setOpen(field), 'field'); };
  const editing: Editing = { open, onOpen: (field) => (field ? show(field) : setOpen(undefined)), onSet: (side, key, value, of) => {
    if (of) return setShared(of.shared, (q, say) => setAnalogField(q, c.id, side, key, value, say), of.say);
    update((q) => setAnalogField(q, c.id, side, key, value));
  } };
  const end = c.receivers.find((x) => x.device === chosen) ?? c.receivers[0];
  const ports = (device: string) => (deviceById(p, device)?.ports ?? []).filter((x) => x.bus === bus.name).map((x) => x.name);
  const findings = useMemo(() => [...analogChecks(p).findings, ...analogChains(p)].filter((f) => f.id.slice(f.id.indexOf(':') + 1).split('/')[0] === c.id), [p, c.id]);
  const free = openReceivers(p, r, c);
  const result = end && analogDelay(p, { channel: c, realization: r, bus, message, signal }, end);
  const unit = signal?.unit ? ` ${signal.unit}` : '';
  const accuracy: ReactNode = !signal ? 'not known' : signal.accuracy === undefined ? <NotStated label="the accuracy of the signal" onClick={() => show('accuracy')} /> : (
    <>±{signal.accuracy}{unit} {accuracyFixed(p, signal.id) ? <Go to="signals" param={signal.id}>Open the signal</Go> : <button type="button" className="an-edit" onClick={() => show('accuracy')}>Change</button>}</>
  );

  return (
    <MayEdit>
    <>
      <Panel
        title={signal?.name ?? c.signalId} note={<span className="mono">{c.id}</span>}
        actions={<button type="button" className="btn danger" aria-expanded={deleting} onClick={onDelete}>Delete channel</button>}
      >
        <p className="secondary" style={{ marginBottom: 12, fontSize: 13 }}>
          {signal ? <Go to="signals" param={signal.id}>Signal</Go> : <span className="error">Its signal is not in the project.</span>}{message && <> in <Go to="messages" param={message.id}>{calledWithSource(p, message)}</Go></>}. Select a value to change it.
        </p>
        {findings.length > 0 && <ul className="an-notes" aria-label="Findings" style={{ margin: '0 0 14px', listStyle: 'none', padding: 0 }}>{findings.map((f) => <li key={f.id}><Level level={f.level} /> {f.text}{f.actual && !f.text.includes(f.actual) ? ` ${f.actual}.` : ''}{f.expected ? ` Needs ${f.expected}.` : ''}</li>)}</ul>}
        <div className="an-ends">
          <div>
            <h3>Source: <Go to="devices" param={c.source.device}>{c.source.device}</Go></h3><p className="muted">{endKind('source', c.source)}</p>
            {from && <PartHead key={from.at} here={from} label={`the source of ${signal?.name ?? c.id}`} />}
            <FieldGroups side="source" name={c.source.device} node={c.source} groups={endFields('source', c, c.source, ports(c.source.device))} editing={editing} closed={CLOSED} sharedOf={(f) => endShared(from, f)} />
          </div>
          <div>
            <h3>Link: {bus.name}</h3><p className="muted">Between the ends</p>
            <FieldGroups side="channel" name={signal?.name ?? c.id} node={c} groups={channelFields(c, signal?.unit ?? '')} editing={editing} sharedOf={(f) => channelShared(from, c, f)} />
            <span className="with-hint" style={{ marginTop: 8 }}><label style={{ display: 'flex', gap: 8, fontSize: 13 }}><input type="checkbox" checked={!!bus.draft} onChange={(e) => update((q) => setBusDraft(q, bus.name, e.target.checked))} /> Provisional link</label><Hint of={HINTS.draft} /></span>
          </div>
          {c.receivers.map((e) => { const here = into.get(e.device); return (
            <div key={e.device}>
              <h3>Receiver: <Go to="devices" param={e.device}>{e.device}</Go></h3><p className="muted">{endKind('receiver', e)}</p>
              {here && <PartHead key={here.at} here={here} label={`${signal?.name ?? c.id} received`} />}
              <FieldGroups side={receiverSide(e.device)} name={e.device} node={e} groups={endFields('receiver', c, e, ports(e.device))} editing={editing} closed={CLOSED} sharedOf={(f) => endShared(here, f)} />
              <button type="button" className="btn danger" style={{ marginTop: 8 }} onClick={() => { onRemove(); update((q) => removeReceiver(q, c.id, e.device)); }}>Remove {e.device} from this channel</button>
            </div>
          ); })}
        </div>
        {free.map((device) => (
          <div key={device} className="row" style={{ marginTop: 12 }}>
            <span className="secondary">{device} is a receiver of {message!.name} and is not on this channel.</span>
            <button type="button" className="btn" onClick={() => update((q) => addReceiver(q, c.id, device, 'converter'))}>Add {device} with an A/D input</button>
            <button type="button" className="btn" onClick={() => update((q) => addReceiver(q, c.id, device, 'direct'))}>Add {device} as an analog load</button>
          </div>
        ))}
      </Panel>
      {!end || !result ? <Panel><p className="warn">This channel has no receiver, so there is no error or delay to work out.</p></Panel> : (
        <>
          {c.receivers.length > 1 && <ChipGroup label="Receiver to work out" options={c.receivers.map((x) => x.device)} value={end.device} onChange={setChosen} />}
          <TransferPanel c={c} r={end} signal={signal} onField={show} />
          <BudgetPanel c={c} r={end} signal={signal} onField={show} accuracy={accuracy} />
          {open === 'accuracy' && signal && <Panel><FieldForm field={ACCURACY} name={signal.name} value={signal.accuracy} onCancel={() => setOpen(undefined)} onApply={(v) => { update((q) => setAccuracy(q, signal.id, v as number | undefined)); setOpen(undefined); }} /></Panel>}
          <Panel title={`Delay to ${end.device}`} actions={<Go to="timing">All paths on Timing</Go>}><AnalogTerms result={result} onField={show} /></Panel>
          <FilterPanel c={c} r={end} signal={signal} onField={show} />
          <ReadingPanel c={c} r={end} signal={signal} onField={show} />
        </>
      )}
    </>
    </MayEdit>
  );
}
