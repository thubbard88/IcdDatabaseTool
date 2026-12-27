import { useMemo } from 'react';
import { keptDesign } from '../../../core/stored/records';
import { busLoad } from '../../../core/busLoad';
import type { Problem } from '../../lib/guided/steps';
import { fieldsOfEncoding } from '../../../core/instances/definitionFields';
import { byInterface } from '../../../core/instances/move';
import { at as fieldAt } from '../../../core/instances/sharedEdit';
import { reachOfEach, type Reach } from '../../../core/instances/touched';
import { projectWith } from '../../../core/editRecords';
import { deviceName, interfaceRevision, messageLabel } from '../../../core/instances/values';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { list, plural } from '../../../core/routing';
import { applyUpgrade, choose, planOf, reviewUpgrade, targetsOf, upgradable, upgradeProblems, upgradeStates, type Party, type Plan, type StepId, type UpgradeDraft, type UpgradeReviewed } from '../../lib/upgradeLrus';
import { upgradeGuide } from '../../lib/upgradeLrusSession';
import { useProject } from '../../model/store';
import { Check, Pick, Text } from '../guided/fields';
import { Applied, Frame, Guided } from '../guided/Guided';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { SelectAll } from '../instances/ChooseLrus';
import { partsOf, ReviewParts } from '../instances/ReviewParts';
import { Touched } from '../instances/Touched';
import { KeyValue, Panel } from '../ui';

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Say what changes', 'One message, for all LRUs that send it. A released revision stays as it is, and the change goes into a new one.'],
  2: ['Let the descriptions send and accept it', 'What is proposed fits. Receivers accept the new revision besides the old one, so they can move first.'],
  3: ['Choose the LRUs', 'Those that you tick move to the new revision of their description. The others stay as they are.'],
  4: ['Review and apply', 'What changes for each LRU, on each bus and in the findings.'],
};

/** A new revision of a shared message for its LRUs, at messages/upgrade:lrus. */
export function UpgradeLrus({ target }: { target?: Target }) {
  const s = upgradeGuide.use();
  return <Guided guide={upgradeGuide} first={{ origin: { screen: 'messages' } }} target={target} done={<Done />}>{s && <Workflow />}</Guided>;
}

interface StepProps { plan: Plan; draft: UpgradeDraft; edit: (change: (d: UpgradeDraft) => UpgradeDraft) => void; problems: Problem[] }

function Workflow() {
  const { base, draft, step, confirmed, accepted, seen } = upgradeGuide.use()!;
  const plan = useMemo(() => planOf(base, draft), [base, draft]);
  const problems = useMemo(() => upgradeProblems(draft, plan), [draft, plan]);
  const states = useMemo(() => upgradeStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const review = useMemo(() => (step === 4 ? reviewUpgrade(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame
      guide={upgradeGuide} states={states} problems={problems} head={HEAD} review={review} howTo="upgrade.md"
      apply={(live) => applyUpgrade(live === seen, base, draft, accepted)} made={() => ({ id: draft.definition, edits: [] })}
    >
      {(shown, go) => {
        const props = { plan, draft, edit: upgradeGuide.edit, problems: shown };
        switch (step) {
          case 1: return <ChangeStep {...props} />;
          case 2: return <InterfacesStep {...props} />;
          case 3: return <LrusStep {...props} />;
          case 4: return review && <Review draft={draft} review={review} accepted={accepted} onAccept={(x) => upgradeGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

const NoMessage = () => <p className="callout warn">Choose the message in step 1 first.</p>;

function ChangeStep({ plan, draft, edit, problems }: StepProps) {
  const { p, before: d, definition, base, isNew, text, sending, differs } = plan;
  const senders = definition ? d.messages.filter((m) => definition.revisions.some((r) => r.id === m.definition) && byInterface(d, m)) : [];
  // In the order of the revisions, so that the last is the one a new revision is made from.
  const now = definition?.revisions.filter((r) => senders.some((m) => m.definition === r.id)) ?? [];
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="Message">
          <div className="as-form">
            <Pick field="definition" label="Message" value={definition ? draft.definition : ''} onChange={(id) => edit(() => choose(p, id))} problems={problems}>
              <option value="">Choose a message</option>
              {upgradable(d).map((x) => <option key={x.id} value={x.id}>{x.revisions.at(-1)!.name}</option>)}
            </Pick>
            {definition && base && (
              <Pick field="to" label="Upgrade to" value={draft.to} onChange={(to) => edit((x) => ({ ...choose(p, x.definition, to), label: x.label }))} problems={problems}>
                <option value="">A new revision, from {now.at(-1)!.label}</option>
                {targetsOf(d, definition).map((r) => <option key={r.id} value={r.id}>{r.label}, {r.state === 'working' ? 'working' : 'released'}</option>)}
              </Pick>
            )}
            {definition && isNew && <Text field="label" label="Label of the new revision" value={draft.label} onChange={(label) => edit((x) => ({ ...x, label }))} problems={problems} />}
          </div>
        </Panel>
        {definition && base && text && (
          <Panel title="Values" note={isNew ? `From ${base.label}` : `As ${base.label} has them`}>
            {!isNew && base.state !== 'working' ? <p>{base.name} {base.label} is released, so it is used as it is.</p> : base.encodings.map((e, i) => {
              const { title, bus, frames } = fieldsOfEncoding(d, e, i, text.frames);
              return (
                <div key={e.id} role="group" aria-label={title} className="as-gap">
                  <h3>{title}</h3>
                  {frames.map(({ id, fields }) => (
                    <div key={id} className="as-form as-gap">
                      {fields.map(([key, label]) => <Text key={key} field={fieldAt(id, key)} label={label} numeric={key !== 'address'} value={text.frames[id][key]} onChange={(v) => edit((x) => ({ ...x, typed: { ...x.typed, [fieldAt(id, key)]: v } }))} problems={problems} />)}
                    </div>
                  ))}
                  {!bus && <p className="as-hint">No LRU sends it this way yet. Its size and jitter can be set once one does.</p>}
                </div>
              );
            })}
            {differs && sending.length > 0 && <p className="callout warn as-gap" role="status">{list(sending)} {sending.length === 1 ? 'sends' : 'send'} {base.label} already, and {sending.length === 1 ? 'changes' : 'change'} too.</p>}
          </Panel>
        )}
        {definition && senders.length > 0 && (
          <Panel title="Signals and layout">
            <p>They are not changed here, but on Messages, at the message that LRUs send now. {now.at(-1)!.state === 'released' ? !isNew && base?.state === 'working' ? `${now.at(-1)!.label} is released, so press Change ${base.label} there when it is offered. This upgrade goes to ${base.label}, with your change.` : `${now.at(-1)!.label} is released, so press Make revision there when it is offered. The new revision then has your change, and this upgrade goes to it.` : `${now.at(-1)!.label} is a working revision, so a change there is for every LRU that sends it.`}</p>
            {!isNew && base?.state === 'released' && now.at(-1)!.state === 'released' && base.id !== now.at(-1)!.id && <p className="callout warn as-gap">That revision is made from {now.at(-1)!.label}. It does not have what is new in {base.label}.</p>}
            <div className="row as-gap">
              <button
                type="button" className="btn"
                onClick={() => { edit((x) => ({ ...x, waits: true })); navigate('messages', senders.find((m) => m.definition === now.at(-1)!.id)!.id); }}
              >
                Change signals or layout on Messages
              </button>
            </div>
            <p className="as-hint as-gap">This draft is kept. Come back to it with Back to the draft, at the top of every screen, and check it against the project.</p>
          </Panel>
        )}
      </div>
      <aside className="as-side" aria-label="About the message">
        {definition && <Panel title="Now"><KeyValue rows={now.map((r) => [`${r.name} ${r.label}`, `Sent by ${list(senders.filter((m) => m.definition === r.id).map((m) => deviceName(d, m.publisher!)))}`])} /></Panel>}
      </aside>
    </div>
  );
}

function InterfacesStep({ plan, edit, problems }: StepProps) {
  const { definition, target, parties, ready, free } = plan;
  if (!definition || !target) return <NoMessage />;
  const set = (id: string, part: Partial<Party['way']>) => edit((x) => ({ ...x, picks: {}, ways: { ...x.ways, [id]: { ...x.ways[id], ...part } } }));
  return (
    <div className="as-body">
      {parties.map(({ owner, sends, receives, from, options, canRevise, way, fits, has }) => {
        const inputs = from.inputs.filter((i) => i.accepts.some((x) => definition.revisions.some((r) => r.id === x)));
        return (
          <Panel key={owner.id} title={from.name} note={sends && receives ? 'Sends and receives it' : sends ? 'Sends it' : 'Receives it'}>
            <div className="as-form">
              <Pick field={`to-${owner.id}`} label={`Revision of ${from.name}`} value={way.to} onChange={(to) => set(owner.id, { to })} problems={problems}>
                {canRevise && <option value="">A new revision, from {from.label}</option>}
                {options.map((r) => <option key={r.id} value={r.id}>{r.label}, {r.state === 'working' ? 'working' : 'released'}</option>)}
              </Pick>
              {!way.to && <Text field={`label-${owner.id}`} label={`Label of the new revision of ${from.name}`} value={way.label} onChange={(label) => set(owner.id, { label })} problems={problems} />}
            </div>
            {fits ? <p className="as-gap">It fits as it is. Nothing in it changes.</p> : (
              <ul className="as-list">
                {sends && <li>It sends {target.name} {target.label}.</li>}
                {inputs.length > 0 && <li>{list(inputs.map((i) => i.name))} {inputs.length === 1 ? 'accepts' : 'accept'} {target.label} besides what {inputs.length === 1 ? 'it accepts' : 'they accept'} now.</li>}
              </ul>
            )}
            {!fits && has.length > 0 && <p className="callout warn as-gap" role="status">{list(has)} {has.length === 1 ? 'has' : 'have'} this revision already, and {has.length === 1 ? 'changes' : 'change'} too.</p>}
          </Panel>
        );
      })}
      {ready.length > 0 && <p>{list(ready)} {ready.length === 1 ? 'is' : 'are'} ready as {ready.length === 1 ? 'it is' : 'they are'}.</p>}
      {!parties.length && <p>No description has to change, and no LRU has to move.</p>}
      {free.length > 0 && <p className="callout">{list(free)} {free.length === 1 ? 'sends it and has' : 'send it and have'} no description, so {free.length === 1 ? 'it is' : 'they are'} not part of this. Afterwards, use Move to another revision on the page of the message.</p>}
    </div>
  );
}

const partsIn = (plan: Plan) => partsOf(plan.before, { design: plan.after, problems: [], notes: plan.notes, choices: plan.choices }, [...plan.moved, ...plan.along]).filter((x) => x.changes.length || x.lost.length || x.misfits.length || x.choices.length);

function LrusStep({ plan, draft, edit, problems }: StepProps) {
  const { before: d, definition, target, parties, along, behind } = plan;
  if (!definition || !target) return <NoMessage />;
  const tick = (id: string, on: boolean) => edit((x) => ({ ...x, on: on ? [...x.on, id] : x.on.filter((y) => y !== id) }));
  const all = parties.flatMap((x) => x.movable);
  const chosen = all.filter((id) => draft.on.includes(id)).length;
  // A ticked LRU as the review will count it. One that is not ticked, as it would be with all of them.
  const reach = useMemo(() => {
    const movable = plan.parties.flatMap((x) => x.movable);
    const ticked = movable.filter((id) => draft.on.includes(id));
    const of = (after: Plan['after'], ids: string[]) => (ids.length ? reachOfEach(plan.p, projectWith(plan.p, after), ids) : new Map<string, Reach>());
    const rest = movable.filter((id) => !draft.on.includes(id));
    return new Map([...of(plan.after, ticked), ...(rest.length ? of(planOf(plan.p, { ...draft, on: movable }).after, rest) : [])]);
  }, [plan, draft]);
  return (
    <div className="as-body">
      {all.length > 0 && <div className="row"><SelectAll every={chosen === all.length} onChange={(on) => edit((x) => ({ ...x, on: on ? all : [] }))} /><span aria-live="polite">{chosen} of {plural(all.length, 'LRU')} selected</span></div>}
      {parties.filter((x) => x.movable.length).map(({ owner, sends, receives, from, way, movable, options }) => (
        <Panel key={owner.id} title={sends && receives ? 'Senders and receivers' : sends ? 'Senders' : 'Receivers'} note={`To ${from.name} ${way.to ? options.find((r) => r.id === way.to)!.label : way.label}`}>
          <div className="row">
            {movable.map((id) => (
              <div key={id}>
                <Check field={`lru-${id}`} checked={draft.on.includes(id)} onChange={(on) => tick(id, on)} problems={problems}>{deviceName(d, id)} <span className="muted">on {interfaceRevision(d, d.devices.find((x) => x.id === id)?.interfaceRevision)?.label}</span></Check>
                <span className="muted">Affects {plural(reach.get(id)?.receivers ?? 0, 'receiver')}. {plural(reach.get(id)?.names ?? 0, 'name')} at {deviceName(d, id)} itself.</span>
              </div>
            ))}
          </div>
        </Panel>
      ))}
      {!all.length && <p>No LRU has to move.</p>}
      {along.length > 0 && <p className="callout warn" role="status">{list(along.map((id) => deviceName(d, id)))} {along.length === 1 ? 'stays' : 'stay'} on {along.length === 1 ? 'its' : 'their'} revision and {along.length === 1 ? 'changes' : 'change'} with it.</p>}
      {behind.length > 0 && <p className="callout warn" role="status">{list(behind.flatMap((x) => x.lrus))} would get {target.name} {target.label} and {behind.flatMap((x) => x.lrus).length === 1 ? 'does' : 'do'} not accept it. Tick {behind.flatMap((x) => x.lrus).length === 1 ? 'it' : 'them'} too.</p>}
      <Panel title="What changes">{chosen || !all.length ? <ReviewParts parts={partsIn(plan)} picks={draft.picks} onPicks={(picks) => edit((x) => ({ ...x, picks }))} /> : <p>No LRU is selected yet.</p>}</Panel>
    </div>
  );
}

function Review({ draft, review: r, accepted, onAccept, onStep }: { draft: UpgradeDraft; review: UpgradeReviewed; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  const { p, before: d, target, parties, moved } = r.plan;
  const loads = r.candidate === p ? [] : p.buses.flatMap((bus) => {
    const after = r.candidate.buses.find((b) => b.id === bus.id);
    const [was, now] = [busLoad(p, bus).text, after && busLoad(r.candidate, after).text];
    return now && was !== now ? [[bus.name, `${was} becomes ${now}`] as [string, string]] : [];
  });
  return (
    <div className="as-body two">
      <div className="as-main">
        {target && (
          <Panel title={`${plural(moved.length, 'LRU')} to ${target.name} ${target.label}`}>
            <KeyValue rows={[
              [`${target.name} ${target.label}`, draft.to ? (r.plan.differs ? 'Edited' : 'Used as it is') : 'Made'],
              ...parties.map((x): [string, string] => [`${x.from.name} ${x.way.to ? x.options.find((y) => y.id === x.way.to)!.label : x.way.label}`, `${!x.way.to ? 'Made' : x.fits ? 'Used as it is' : 'Edited'}, for ${list([...x.has, ...x.movable.filter((id) => moved.includes(id)).map((id) => deviceName(d, id))]) || 'no LRU yet'}`]),
              ['Stays', 'Wiring, every ID, who reads whom, and values set for one LRU'],
            ]} />
          </Panel>
        )}
        {r.candidate !== p && <Touched from={p} to={r.candidate} also={moved} />}
        <Panel title="What changes"><ReviewParts parts={partsIn(r.plan).map((x) => ({ ...x, choices: [] }))} picks={{}} onPicks={() => undefined} /></Panel>
        <Panel title="Bus load">{loads.length ? <KeyValue rows={loads} /> : <p>No bus load changes.</p>}</Panel>
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <EditsPanel of={r} />
        <OneEdit />
      </aside>
    </div>
  );
}

function Done() {
  const { project } = useProject();
  const { draft } = upgradeGuide.use()!;
  const d = useMemo(() => keptDesign(project), [project]);
  const owner = d.definitions.find((x) => x.id === draft.definition);
  const r = owner?.revisions.find((x) => (draft.to ? x.id === draft.to : x.label === draft.label.trim()));
  if (!owner || !r) return null;
  const senders = d.messages.filter((m) => m.definition === r.id);
  const working = d.interfaces.flatMap((x) => x.revisions.filter((y) => y.state === 'working' && (y.outputs.some((o) => o.definition === r.id) || y.inputs.some((i) => i.accepts.includes(r.id)))).map((y) => ({ owner: x, revision: y })));
  const open = (to: () => void) => { upgradeGuide.end(); to(); };
  return (
    <Applied
      guide={upgradeGuide} title={`${r.name} ${r.label} is in the working copy`} undo="Undo this upgrade"
      actions={<button type="button" className="btn primary" onClick={() => open(() => navigate('messages', undefined, { definition: owner.id, revision: r.id }))}>Open the message</button>}
    >
      <Panel title="What was done"><KeyValue rows={[['Sent by', list(senders.map((m) => messageLabel(d, m))) || 'Nobody yet'], ['State', r.state === 'working' ? 'Working' : 'Released']]} /></Panel>
      {working.length > 0 && (
        <Panel title="Release comes later">
          <p>Nothing was released. When all is well in Checks, release the revisions of the descriptions. That releases the message as well, and is final.</p>
          <div className="row as-gap">{working.map(({ owner: x, revision: y }) => <button key={y.id} type="button" className="btn" onClick={() => open(() => navigate('descriptions', undefined, { interface: x.id, revision: y.id }))}>Open {y.name} {y.label}</button>)}</div>
        </Panel>
      )}
    </Applied>
  );
}
