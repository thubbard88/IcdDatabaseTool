import { useEffect, useMemo, useRef, useState } from 'react';
import { connectorLibrary, findType } from '../../../core/connectorTypes';
import type { Part, PartKind } from '../../../core/instances/hardware';
import { hardwareUsers, type PartUser } from '../../../core/instances/hardwareUse';
import { editInterface } from '../../../core/instances/revisions';
import type { InterfaceRevision } from '../../../core/instances/types';
import type { DeviceType } from '../../../core/model/types';
import type { Target } from '../../../core/places';
import { list, plural } from '../../../core/routing';
import { besideName, newPart, withoutPart } from '../../lib/hardware/part';
import type { InstanceView } from '../../lib/instances/view';
import { leaving } from '../../lib/openEdits';
import { fromLink } from '../../lib/router';
import { Problems } from '../instances/Revisions';
import { Editing, useReadOnly } from '../readOnly/Editing';
import { Panel } from '../ui';
import { focusHere } from '../useArrival';
import { useDone } from '../useDone';
import { HARDWARE_EDIT, PartEditor } from './PartEditor';
import { PartView, usedBy } from './PartView';
import { ShareHardware } from './ShareHardware';
import './hardware.css';

/** With more parts than this they start closed, each with a line that says what it is. */
const OPEN = 3;
const KINDS: { kind: PartKind; title: string; add: string }[] = [
  { kind: 'connector', title: 'Connectors', add: 'Add a connector' }, { kind: 'discrete', title: 'Discrete ends', add: 'Add a discrete end' }, { kind: 'analog', title: 'Analog ends', add: 'Add an analog end' },
];

type Doing = { revision: string } & ({ what: 'part'; part: Part; n: number; /** What the reader came to let each LRU set. */ allow?: string[] } | { what: 'share' });

/** What the hardware of a description is, for one revision: its connectors, discrete ends and analog ends, who uses them, and the way to share what LRUs have the same. */
export function HardwareData({ view, revision: r, type, asked, onRevisions, onRevision }: {
  view: InstanceView; revision: InterfaceRevision; type: DeviceType;
  /** The part that a link asked for, or its form. */
  asked?: Target;
  onRevisions: () => void;
  /** Sharing made a new revision, which is the one to look at. */
  onRevision: (id: string) => void;
}) {
  const { design: d } = view;
  const [doing, setDoing] = useState<Doing>();
  const [said, setSaid] = useDone();
  const [failed, setFailed] = useState<string[]>([]);
  const opener = useRef<HTMLElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const { parts, ownData } = useMemo(() => hardwareUsers(d, r.id), [d, r.id]);
  const installed = useMemo(() => d.devices.filter((x) => x.interfaceRevision === r.id).length, [d, r.id]);
  const name = useMemo(() => {
    const [lib, refs, signals] = [connectorLibrary(view.project), new Map((r.hardware?.connectors ?? []).map((c) => [c.id, c.ref])), new Map(d.signals.map((s) => [s.id, s.name]))];
    return (id: string) => refs.get(id) ?? findType(lib, id)?.label ?? signals.get(id) ?? id;
  }, [view.project, d.signals, r]);
  const now = doing?.revision === r.id ? doing : undefined;
  const single = r.typeIds.length === 1;
  const draft = r.state !== 'released';
  const start = (next: Doing) => { const from = document.activeElement as HTMLElement; leaving(() => { opener.current = from; setSaid(''); setFailed([]); setDoing(next); }, HARDWARE_EDIT, 'field'); };
  const readOnly = useReadOnly();
  const box = useRef<HTMLDivElement>(null);
  // Only for a link that was just followed: Forward shows the page as it is.
  const [arrived] = useState(() => (fromLink() ? asked : undefined));
  const [seen, setSeen] = useState<Target>();
  const wanted = asked && (asked === arrived || fromLink()) ? parts.find((x) => x.part.id === asked.part)?.part : undefined;
  useEffect(() => {
    if (!asked || !wanted || asked === seen) return;
    setSeen(asked);
    if (asked.field && draft && single && !readOnly) return start({ revision: r.id, what: 'part', part: wanted, n: (now?.what === 'part' ? now.n : 0) + 1, allow: asked.field.split('|') });
    const line = box.current?.querySelector<HTMLElement>(`[data-part="${CSS.escape(wanted.id)}"] summary`);
    line?.scrollIntoView?.({ block: 'start' });
    return focusHere(line);
  }, [asked]);
  const close = () => {
    setDoing(undefined);
    // A link that opened the form was on another page.
    if (opener.current?.isConnected && opener.current !== document.body) opener.current.focus(); else line.current?.focus();
  };
  const done = (text: string) => { setDoing(undefined); setSaid(text); line.current?.focus(); };
  const remove = (p: Part) => leaving(() => {
    const x = view.run((e, newId) => editInterface(e, r.id, ({ hardware, ...c }) => { const left = withoutPart(hardware, p.id); return { ...c, ...(left ? { hardware: left } : {}) }; }, newId));
    setFailed(x.problems);
    if (!x.problems.length) done(`Removed ${p.name}. Undo brings it back.`);
  }, HARDWARE_EDIT, 'field');
  const isOpen = (kind: PartKind, id: string) => now?.what === 'part' && now.part.kind === kind && now.part.id === id;
  // The button that opened a form closes it.
  const edit = (part: Part) => (isOpen(part.kind, part.id) ? leaving(close, HARDWARE_EDIT, 'field') : start({ revision: r.id, what: 'part', part, n: (now?.what === 'part' ? now.n : 0) + 1 }));
  return (
    <Panel title="Hardware data" note={`What all units have in common, in ${r.label}: connectors, discretes and analog channels`}>
      <div ref={box} className="stack">
        <p ref={line} tabIndex={-1} aria-live="polite" className={said ? 'ok' : 'sr-only'}>{said}</p>
        {!single ? <p>{r.name} {r.label} is for {plural(r.typeIds.length, 'LRU type')}. Only a description for exactly one LRU type can say what its hardware is.</p> : <>
          {!draft && <p>{r.label} is released, so its hardware data cannot be changed. Make a new revision under <button type="button" className="sig-link" onClick={onRevisions}>Revisions</button>, and change it there. Share hardware data makes one by itself where it needs one.</p>}
          <div className="row">
            {installed > 0 && <Editing><button type="button" className="btn" title="Puts what installed LRUs have the same into the description" aria-expanded={now?.what === 'share'} onClick={() => (now?.what === 'share' ? leaving(close, HARDWARE_EDIT) : start({ revision: r.id, what: 'share' }))}>Share hardware data</button></Editing>}
            {draft && KINDS.map((k) => <Editing key={k.kind}><button type="button" className="btn" aria-expanded={isOpen(k.kind, '')} onClick={() => edit(newPart(k.kind))}>{k.add}</button></Editing>)}
          </div>
          {ownData.length > 0 && now?.what !== 'share' && <p className="muted">{list(ownData.map((x) => x.name))} {ownData.length === 1 ? 'does' : 'do'} not use all of it, and {ownData.length === 1 ? 'has' : 'have'} own entries instead. That is allowed.</p>}
          <Problems title="Nothing was changed" problems={failed} />
          {now?.what === 'share' && <ShareHardware view={view} revision={r} onCancel={close} onDone={(id, text) => { done(text); if (id !== r.id) onRevision(id); }} />}
          {now?.what === 'part' && <PartEditor key={now.n} view={view} revision={r} type={type} part={now.part} allow={now.allow} onDone={done} onCancel={close} />}
        </>}
        {!parts.length && <p className="muted">No hardware data is entered here yet. Each LRU has the values that were entered for it.</p>}
        {KINDS.map(({ kind, title }) => {
          const of = parts.filter((x) => x.part.kind === kind);
          return of.length > 0 && (
            <section key={kind} aria-label={title}>
              <h3 className="hw-kind">{title}</h3>
              {of.map(({ part, users }) => <One key={part.id} part={part} users={users} open={parts.length <= OPEN || part.id === wanted?.id} name={name} draft={draft && single} editing={isOpen(kind, part.id)} onEdit={() => edit(part)} onRemove={() => remove(part)} />)}
            </section>
          );
        })}
      </div>
    </Panel>
  );
}

function One({ part: p, users, open: first, name, draft, editing, onEdit, onRemove }: { part: Part; users: PartUser[]; open: boolean; name: (id: string) => string; draft: boolean; editing: boolean; onEdit: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(first);
  const own = users.reduce((n, u) => n + u.own.length, 0);
  const why = `hw-${p.id}-why`;
  return (
    <details className="hw-part" data-part={p.id} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><strong>{p.name}</strong> <span className="muted">{besideName(p)}{usedBy(users)}{own > 0 && `, ${plural(own, 'own value')}`}</span></summary>
      {/* Drawn only when it is unfolded: a connector can have 128 pins. */}
      {open && (
        <div className="hw-body">
          {draft && (
            <div className="row">
              <Editing><button type="button" className="btn" aria-label={`Edit ${p.name}`} aria-expanded={editing} onClick={onEdit}>Edit</button></Editing>
              <Editing><button type="button" className="btn danger" aria-label={`Remove ${p.name}`} disabled={users.length > 0} aria-describedby={users.length ? why : undefined} onClick={onRemove}>Remove</button></Editing>
              {users.length > 0 && <span id={why} className="muted">It cannot be removed while LRUs use it.</span>}
            </div>
          )}
          <PartView part={p} users={users} name={name} />
        </div>
      )}
    </details>
  );
}
