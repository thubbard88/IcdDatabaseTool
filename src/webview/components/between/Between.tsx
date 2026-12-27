import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { busesFor, entersOn, firstBus, firstMessage, lrusFor, messagesFor, moreBuses, NEW_MESSAGE, noShared, type Group } from '../../lib/between/choices';
import { betweenEdit, planBetween, portFor, type Between as Wanted, type Plan, type What } from '../../../core/between/plan';
import type { Place } from '../../../core/descriptions/waiting';
import type { Edited, InstanceDesign, NewId } from '../../../core/instances/types';
import { definitionRevision, deviceName, deviceOf } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { applied } from '../../lib/openEdits';
import { Go } from '../../lib/router';
import { list } from '../../../core/routing';
import { useOutcome } from '../../model/analysis';
import type { Bus, Project } from '../../../core/model/types';
import { Field } from '../descriptions/Field';
import { FrameForm } from '../descriptions/FrameForm';
import { WordForm } from '../descriptions/WordForm';
import { Findings } from '../instances/Findings';
import { Problems } from '../instances/Revisions';
import { Editing } from '../readOnly/Editing';
import { useChanged, useUnapplied } from '../Unapplied';
import '../descriptions/descriptions.css';

/** The key of this form. That of the frame or word in it is its own. */
const BETWEEN_EDIT = 'between';
const PAUSE_MS = 250;
type Edit = (d: InstanceDesign, newId: NewId) => Edited;

const Options = ({ groups }: { groups: Group[] }) => groups.map((g) => (
  <optgroup key={g.title} label={g.title}>{g.offers.map((x) => <option key={x.id} value={x.id} disabled={!!x.why}>{x.label}{x.why ? `. ${x.why}` : ''}</option>)}</optgroup>
));

/** One message from one LRU to others: who, on which bus, and what. Ports, specifications and subscriptions follow, and are applied as one edit. */
export function Between({ view, from: sender = '', to: receiver, onDone, onCancel }: {
  view: InstanceView;
  /** Permanent ID of the LRU that sends, or of the one that receives, where the form is opened from its page. */
  from?: string; to?: string;
  /** `definition` is the DefinitionRevision.id of what is sent. */
  onDone: (said: string, sent: { from: string; definition: string }) => void;
  onCancel: () => void;
}) {
  const { design: d, project: p } = view;
  const [from, setFrom] = useState(sender);
  const [to, setTo] = useState<string[]>(receiver ? [receiver] : []);
  /** What a person chose. Until then the form proposes. */
  const [chosen, setChosen] = useState<{ bus?: string; message?: string; more?: string[] }>({});
  const [entered, setEntered] = useState<{ edit: Edit }>();
  /** What follows takes a third of a second to work out on a whole aircraft, so while somebody types it waits for a pause. */
  const pause = useRef<{ waiting?: ReturnType<typeof setTimeout>; there?: boolean }>({});
  const onTyped = useCallback((edit: Edit | undefined) => {
    const x = pause.current;
    clearTimeout(x.waiting);
    if (edit && x.there) x.waiting = setTimeout(() => setEntered({ edit }), PAUSE_MS);
    else setEntered(edit && { edit });
    x.there = !!edit;
  }, []);
  useEffect(() => () => clearTimeout(pause.current.waiting), []);
  const [failed, setFailed] = useState<string[]>([]);
  useUnapplied(BETWEEN_EDIT, 'Message between LRUs', useChanged([from, to, chosen]));

  const buses = useMemo(() => (from ? busesFor(p, d, from, to) : []), [p, d, from, to]);
  const busId = chosen.bus ?? firstBus(buses, to);
  const bus = from ? p.buses.find((b) => b.id === busId) : undefined;
  const apart = useMemo(() => (from && buses.length ? noShared(p, d, from, to) : undefined), [p, d, from, to, buses]);
  const messages = useMemo(() => (bus ? messagesFor(p, d, from, to, bus) : []), [p, d, from, to, bus]);
  const offered = (id: string | undefined) => (id === NEW_MESSAGE ? !!entersOn(bus) : messages.some((g) => g.offers.some((x) => x.id === id)));
  const message = !bus ? '' : offered(chosen.message) ? chosen.message! : firstMessage(d, messages, from, to, bus);
  const enters = message === NEW_MESSAGE;
  /** The other buses that it has a packing for. A new one is packed for one bus. */
  const further = useMemo(() => (bus && message && !enters ? moreBuses(p, d, message, bus, buses) : []), [p, d, message, enters, bus, buses]);
  const more = useMemo(() => (chosen.more ?? []).filter((id) => further.some((x) => x.id === id && !x.why)), [chosen.more, further]);

  const wanted = useMemo((): Wanted | undefined => {
    const what: What | undefined = !message ? undefined : !enters ? { definition: message } : entered ? { enter: entered.edit } : 'new';
    return what && { from, to, bus: busId, more, what };
  }, [from, to, busId, more, message, enters, entered]);
  const plan = useMemo(() => wanted && planBetween(p, d, wanted), [p, d, wanted]);

  // Not by the bus: that follows from the sender.
  const senders = useMemo(() => (sender ? [] : lrusFor(p, d, 'send', to)), [p, d, sender, to]);
  const definition = message && !enters ? message : undefined;
  const readers = useMemo(() => (from ? lrusFor(p, d, 'receive', [from, ...to], bus, definition) : []), [p, d, from, to, bus, definition]);
  const name = (id: string) => deviceName(d, id);
  const busName = (id: string) => p.buses.find((b) => b.id === id)?.name ?? id;

  /** Applies all of it, with what the form of the frame or word made. */
  const run = (what: What): Edited => {
    const done = view.run(betweenEdit(p, { from, to, bus: busId, more, what }));
    if (!done.problems.length) applied(BETWEEN_EDIT);
    return done;
  };
  const finish = (definitionId: string, title: string) => onDone(`${name(from)} sends ${title}${to.length ? ` to ${list(to.map(name))}` : ''} on ${list([bus!.id, ...more].map(busName))}. Undo takes it back.`, { from, definition: definitionId });
  const apply = () => {
    const done = run({ definition: message });
    setFailed(done.problems);
    const r = definitionRevision(d, message);
    if (!done.problems.length) finish(message, `${r?.name} ${r?.label}`);
  };
  const follows = plan && <Follows plan={plan} project={p} />;
  return (
    <section className="panel stack entry" aria-label="Message between LRUs">
      <div className="panel-head"><h2>{receiver ? `${name(receiver)} receives a message` : sender ? `${name(sender)} sends a message` : 'Send a message'}</h2></div>
      <Editing><div className="entry-fields">
        {!sender && (
          <Field label="From LRU">{(about) => (
            <select {...about} autoFocus value={from} onChange={(e) => { setFrom(e.target.value); setTo(to.filter((x) => x !== e.target.value)); setChosen({ message: chosen.message }); }}>
              <option value="">Choose the sender</option>
              <Options groups={senders} />
            </select>
          )}</Field>
        )}
        {from && (
          <Field label={to.length ? 'Another receiver' : 'To LRU'}>{(about) => (
            <select {...about} autoFocus={!!sender} value="" onChange={(e) => e.target.value && setTo([...to, e.target.value])}>
              <option value="">{to.length ? 'None' : 'Nobody yet'}</option>
              <Options groups={readers} />
            </select>
          )}</Field>
        )}
        {from && (
          <Field label="Bus">{(about) => (
            <select {...about} value={bus ? busId : ''} onChange={(e) => setChosen({ ...chosen, bus: e.target.value })}>
              <option value="">Choose a bus</option>
              {buses.map((x) => <option key={x.id} value={x.id} disabled={!!x.why}>{x.label}{x.why ? `. ${x.why}` : ''}</option>)}
            </select>
          )}</Field>
        )}
        {bus && (
          <Field label="Message">{(about) => (
            <select {...about} value={message} onChange={(e) => setChosen({ ...chosen, message: e.target.value })}>
              <option value="">Choose a message</option>
              {entersOn(bus) && <option value={NEW_MESSAGE}>New {entersOn(bus)}</option>}
              <Options groups={messages} />
            </select>
          )}</Field>
        )}
        {further.length > more.length && (
          <Field label="Another bus">{(about) => (
            <select {...about} value="" onChange={(e) => e.target.value && setChosen({ ...chosen, more: [...more, e.target.value] })}>
              <option value="">None</option>
              {further.filter((x) => !more.includes(x.id)).map((x) => <option key={x.id} value={x.id} disabled={!!x.why}>{x.label}{x.why ? `. ${x.why}` : ''}</option>)}
            </select>
          )}</Field>
        )}
      </div></Editing>
      {to.length > 0 && !(receiver && to.length === 1) && (
        <div className="row">Received by {to.map((id) => (
          <span key={id}>{name(id)}{id !== receiver && <>{' '}<button type="button" className="btn inst-small" aria-label={`Take out ${name(id)}`} onClick={() => setTo(to.filter((x) => x !== id))}>Take out</button></>}</span>
        ))}</div>
      )}
      {more.length > 0 && (
        <div className="row">Sent on {busName(busId)} and {more.map((id) => (
          <span key={id}>{busName(id)}{' '}<button type="button" className="btn inst-small" aria-label={`Take out ${busName(id)}`} onClick={() => setChosen({ ...chosen, more: more.filter((x) => x !== id) })}>Take out</button></span>
        ))}</div>
      )}
      {!bus && apart && <p>{apart}</p>}
      {from && !buses.length && <p>There is no bus yet. <Go to="buses">Add one on Connections</Go></p>}
      {enters && bus ? (
        <Entered
          key={entersOn(bus)} view={view} from={from} to={to} bus={bus} follows={follows} blocked={!!plan?.problems.length} onTyped={onTyped}
          run={(edit) => run({ enter: edit })} onDone={finish} onCancel={onCancel}
        />
      ) : <>
        {follows}
        <Problems title="Nothing was changed" problems={failed} />
        <div className="row">
          <Editing><button type="button" className="btn primary" disabled={!plan || plan.problems.length > 0} onClick={apply}>Apply</button></Editing>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </>}
    </section>
  );
}

/** The fields of a new frame or word, as Descriptions has them, with the one Apply of this form. */
function Entered({ view, from, to, bus, follows, blocked, onTyped, run, onDone, onCancel }: {
  view: InstanceView; from: string; to: string[]; bus: Bus; follows: ReactNode; blocked: boolean;
  onTyped: (edit: Edit | undefined) => void; run: (edit: Edit) => Edited; onDone: (definition: string, title: string) => void; onCancel: () => void;
}) {
  const { design: d, project: p } = view;
  const device = deviceOf(d, from)!;
  const type = d.deviceTypes?.find((t) => t.id === device.typeId);
  const port = portFor(p, d, device, bus, 'send');
  const name = typeof port === 'string' ? bus.name : port.name;
  const place = useMemo((): Place => {
    const own = type?.ports.find((x) => x.id === name);
    // The frame is for the bus: a CAN port can be on a CAN FD bus.
    return { type: type ?? { id: '', name: deviceName(d, from), ports: [] }, port: { ...(own?.protocol === bus.protocol ? own : {}), id: name, protocol: bus.protocol } };
  }, [d, type, from, name, bus]);
  const Form = entersOn(bus) === 'word' ? WordForm : FrameForm;
  // What is applied is more than the frame, so the edit of the form goes through here.
  let made: Edited | undefined;
  return (
    <Form
      view={{ ...view, run: (edit) => (made = run(edit)) }} place={place} onClose={onCancel}
      within={{ save: 'Apply', blocked, subsystem: device.subsystemId ?? to.map((id) => deviceOf(d, id)?.subsystemId).find(Boolean), follows, onTyped }}
      onAdded={() => {
        const r = made!.design.definitions.find((x) => !d.definitions.some((y) => y.id === x.id))!.revisions[0];
        onDone(r.id, `${r.name} ${r.label}`);
      }}
    />
  );
}

/** What the message comes to, what changes for it, and what Checks says after it. */
function Follows({ plan, project }: { plan: Plan; project: Project }) {
  const outcome = useOutcome(project, plan.project);
  return (
    <div className="entry-preview stack" role="region" aria-label="What follows">
      {plan.problems.length > 0 ? <Problems title="This cannot be done" problems={plan.problems} /> : <>
        <ul>{plan.does.map((x) => <li key={x}>{x}</li>)}</ul>
        {plan.also.length > 0 && <div><p><strong>This also changes:</strong></p><ul>{plan.also.map((x) => <li key={x}>{x}</li>)}</ul></div>}
        {plan.project !== project && <Findings of={outcome} />}
      </>}
    </div>
  );
}
