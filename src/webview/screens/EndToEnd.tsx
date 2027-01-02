import { useMemo } from 'react';
import type { ScreenProps } from '../App';
import { Characteristics } from '../components/endToEnd/Characteristics';
import { Delay } from '../components/endToEnd/Delay';
import { Mend } from '../components/endToEnd/Mend';
import { Compare } from '../components/endToEnd/Compare';
import { PathBoxes } from '../components/endToEnd/PathBoxes';
import { Why } from '../components/installed/Why';
import { TakesPart } from '../components/endToEnd/TakesPart';
import { Page, PageHead, Panel } from '../components/ui';
import { StepOf } from '../components/workflow/StepOf';
import { analogSlow, busOf, choicesOf, frameText, missingOf, portOf, signalsOfLru, targetOf, valueRowsOf, verdictOf, type Choice } from '../../core/endToEndPath';
import { Go, navigate, select } from '../lib/router';
import type { Target } from '../../core/places';
import { busesOf, deviceById, list } from '../../core/routing';
import { softwareNote } from '../../core/endToEndBlocks';
import { marginText } from '../../core/timing';
import { outcomeWords, VERDICT } from '../../core/verdict';
import { useInstances } from '../model/instances';
import { useProject } from '../model/store';
import type { Project } from '../../core/model/types';
import '../components/endToEnd/endToEnd.css';

const LEDE = 'One signal on one path, from the variable in the LRU that sends it to the variable in the LRU that uses it. What is required stands beside what is specified and calculated. Nothing is entered here.';

/** "To FCC-A · CAN-A, 0x18F at CAN1" */
function pathLabel(p: Project, c: Choice, lru: string): string {
  const where = [busOf(c) ?? 'no path', frameText(p, c)].filter(Boolean).join(', ');
  const other = c.sender === lru ? `To ${c.receiver ?? 'no receiver'}` : `From ${c.sender ?? 'no sender'}`;
  return `${other} · ${where}${portOf(c) ? ` at ${portOf(c)}` : ''}${c.lost ? ', not delivered' : ''}`;
}

/** Step 4: one signal of one installed LRU, from end to end. */
export function EndToEnd({ param, target }: ScreenProps) {
  const { project } = useProject();
  const { design } = useInstances();
  const named = param !== undefined ? deviceById(project, param) : undefined;
  const lru = param !== undefined ? named : project.devices.find((d) => project.messages.length && signalsOfLru(project, d.id).length) ?? project.devices[0];
  const signals = useMemo(() => (lru ? signalsOfLru(project, lru.id) : []), [project, lru]);
  const chosen = signals.find((x) => x.signal.id === target?.signal) ?? (target?.signal === undefined ? signals[0] : undefined);
  const choices = useMemo(() => (lru && chosen ? choicesOf(project, lru.id, chosen.signal.id) : []), [project, lru, chosen]);
  // A link that no longer fits is said, never swapped for another path without a word.
  const wanted = Object.entries(target ?? {}).filter(([k]) => ['message', 'publisher', 'receiver', 'frame', 'port'].includes(k));
  const found = choices.find((c) => wanted.every(([k, v]) => targetOf(c)[k as keyof Target] === v));
  const choice = found ?? choices[0];
  const values = useMemo(() => (choice ? valueRowsOf(project, choice) : []), [project, choice]);
  const verdict = choice && verdictOf(choice, values, analogSlow(project, choice));
  const missing = choice ? missingOf(project, choice) : [];
  const open = values.filter((r) => r.verdict === 'fails' || (r.verdict === 'unknown' && r.key !== 'error'));
  const delay = choice?.route?.result;
  const outside = choice && softwareNote(project, choice);

  return (
    <Page>
      <StepOf step={4} />
      <PageHead title={chosen ? `End to end: ${chosen.signal.name}` : 'End to end'} lede={LEDE} />
      {lru && (
        <div className="e2e-pickers">
          <label className="field">
            <span>Installed LRU</span>
            <select value={lru.id} onChange={(e) => navigate('endtoend', e.target.value)}>
              {project.devices.map((d) => <option key={d.uid ?? d.id} value={d.id}>{d.id}</option>)}
            </select>
          </label>
          {signals.length > 0 && (
            <label className="field">
              <span>Signal</span>
              <select value={chosen?.signal.id ?? ''} onChange={(e) => select({ signal: e.target.value })}>
                {!chosen && <option value="">Choose a signal</option>}
                {(['sends', 'receives'] as const).map((role) => (
                  <optgroup key={role} label={role === 'sends' ? 'Sends' : 'Receives'}>
                    {signals.filter((x) => x.role === role).map((x) => <option key={x.signal.id} value={x.signal.id}>{x.signal.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          {choice && (
            <label className="field">
              <span>Receiver and path</span>
              <select value={choice.key} onChange={(e) => select(targetOf(choices.find((c) => c.key === e.target.value)!))}>
                {choices.map((c) => <option key={c.key} value={c.key}>{pathLabel(project, c, lru.id)}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {param !== undefined && !named && <Panel title="No such LRU"><p role="status">{param} is not an installed LRU of this project. <Go to="endtoend">Choose another</Go></p></Panel>}
      {!lru && param === undefined && <Panel title="No installed LRU yet"><p>Install an LRU first, in Step 2. <Go to="devices">Open Installed LRUs</Go></p></Panel>}
      {lru && !signals.length && <Panel title={`${lru.id} sends and receives no signal`}><p>Say what it sends in Step 1 and what it receives in Step 3. <Go to="devices" param={lru.uid ?? lru.id}>Open {lru.id}</Go></p></Panel>}
      {lru && signals.length > 0 && !chosen && <p role="status">{lru.id} neither sends nor receives {target?.signal}. Choose one of its signals.</p>}
      {choice && verdict && (
        <div className="e2e">
          {wanted.length > 0 && !found && <p className="warn" role="status">The path of this link is no longer there. Another one is shown.</p>}
          <Panel title="Result">
            <p><span className={`badge ${VERDICT[verdict].tone}`}><span aria-hidden="true">{VERDICT[verdict].icon} </span>{verdict}</span> {VERDICT[verdict].means}</p>
            {outside && <p>Not in this result: {outside}</p>}
            {(open.length > 0 || delay?.late) && (
              <ul className="e2e-missing" aria-label="What keeps it from passing">
                {delay?.late && <li>Delay: {outcomeWords(delay)}. Margin: {marginText(delay)}.</li>}
                {open.map((r) => <li key={r.label}>{r.label}: {r.text}</li>)}
              </ul>
            )}
            {choice.lost && (
              <>
                <p>Not delivered on this path. {choice.message.name} still arrives on {list(busesOf(choice.lost.by))}.</p>
                <Why project={project} lru={choice.receiver} reasons={choice.lost.reasons} bus={busOf(choice)} what={`the path on ${busOf(choice)}`} back={{ label: 'End to end' }} />
              </>
            )}
            {missing.length > 0 && (
              <ul className="e2e-missing" aria-label="What is missing">
                {missing.map((m) => <li key={m.text}>{m.text.replace(/\.$/, '')}. <Mend link={m.link} about={m.text} /></li>)}
              </ul>
            )}
          </Panel>
          {choice.receiver && <Compare project={project} receiver={choice.receiver} signal={choice.signal} shown={choice.key} />}
          <Panel title="The path"><PathBoxes project={project} choice={choice} /></Panel>
          <TakesPart project={project} choice={choice} />
          <Panel title="Delay" note={<Go to="timing" param={choice.signal.id} target={{ signal: choice.signal.id, receiver: choice.receiver, frame: choice.route?.frame?.id }}>Open in Timing</Go>}>
            <Delay project={project} choice={choice} />
          </Panel>
          <Panel title="Required, specified, calculated"><Characteristics project={project} design={design} choice={choice} values={values} /></Panel>
        </div>
      )}
    </Page>
  );
}
