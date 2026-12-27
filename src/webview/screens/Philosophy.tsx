import { useMemo, useState, type ReactNode } from 'react';
import { Page, PageHead, Panel } from '../components/ui';
import { SharedDrawing } from '../components/SharedDrawing';
import { hasOverview } from '../../core/overview';
import { AROUND, followable, GAPS, LAYERS, linesFor, SHARED } from '../lib/philosophy';
import { Go } from '../lib/router';
import { screenLabel } from '../../core/places';
import { FIRST_ACTION, STEPS, type Step } from '../lib/steps';
import { useProject } from '../model/store';
import './philosophy.css';

/** What each of the four steps takes, gives and ends with, and where it is done. */
const FOUR: { step: Step; enter: string; works: string; done: string; screen: ReactNode }[] = [
  {
    step: 1,
    enter: 'What its specification says, in the order the document gives it: ports, the words and frames it sends with their signals, and what it needs to receive.',
    works: 'Whether each definition is complete. No bus, installed LRU or receiver is needed, so a supplier ICD is entered the day it arrives.',
    done: 'Every message it sends is defined: its signals, and how they are packed on the port.',
    screen: <Go to="descriptions">Descriptions</Go>,
  },
  {
    step: 2,
    enter: 'The installed LRUs, each from a revision of a description. The buses, the ports on them, and the pins.',
    works: 'Which messages can reach which LRU. Ports that do not agree are refused, with the reason. A port that is not wired reads Unconnected.',
    done: 'Every port that has to carry something is connected.',
    screen: <>Aircraft › <Go to="devices">Installed LRUs</Go>, <Go to="buses">Connections</Go></>,
  },
  {
    step: 3,
    enter: 'On the receiving LRU: the source of each need, and the messages it reads. Then the names its software uses, for each physical path.',
    works: 'What is available to this receiver and what is not, with the reason and the place to mend it. Only a message that is defined and arrives can be chosen. Sharing a bus does not make an LRU a receiver.',
    done: 'Every required need has a source, and every signal it uses has a name.',
    screen: <>Aircraft › <Go to="devices">Installed LRUs</Go> › one LRU › Receives</>,
  },
  {
    step: 4,
    enter: 'Nothing. Choose an installed LRU and one of its signals.',
    works: 'What is required, specified and calculated along the path, for the receiver you choose.',
    done: 'Every delivery passes, or says what is estimated or missing.',
    screen: <>Analysis › <Go to="endtoend">{screenLabel('endtoend')}</Go></>,
  },
];

/** The four steps, in order. Each link only opens a screen. */
function FourSteps({ installed }: { installed: number }) {
  const describe = <Go to="descriptions" target={{ show: 'describe' }}>{FIRST_ACTION}</Go>;
  return (
    <Panel title="Where do I start?" className="phil-workflow">
      <p className="phil-begin">
        {installed
          ? <>A new kind of LRU starts at step 1: {describe}. For one that is installed already, open it on <Go to="devices">Installed LRUs</Go>.</>
          : <>Start with step 1: {describe}. It needs only the specification.</>}
      </p>
      <ol className="phil-steps" aria-label="The four steps">
        {FOUR.map((x) => (
          <li key={x.step}>
            <h3><span className="phil-number">{x.step}</span> {STEPS[x.step]}</h3>
            <dl>
              <dt>You enter</dt><dd>{x.enter}</dd>
              <dt>The workbench works out</dt><dd>{x.works}</dd>
              <dt>Done when</dt><dd>{x.done}</dd>
            </dl>
            <p className="phil-where">Screen: {x.screen}</p>
          </li>
        ))}
      </ol>
      <p className="secondary phil-begin">For a direct connection, use <Go to="analog">Analog I/O</Go> or <Go to="discretes">Discretes</Go> instead of a bus. Equipment designed in house can also start from what a value means, with Add signal on <Go to="signals">Signals</Go>.</p>
    </Panel>
  );
}

/** The opening page: what each layer means, before anything is edited in it. */
export function Philosophy() {
  const { project } = useProject();
  const signals = useMemo(() => followable(project), [project]);
  const [picked, setPicked] = useState<string>();
  const signal = signals.find((s) => s.id === picked) ?? signals[0];
  const lines = useMemo(() => (signal ? linesFor(project, signal.id) : undefined), [project, signal]);

  return (
    <Page>
      <PageHead title="Philosophy" lede="The workbench describes one system four times over, and each layer answers a different question. They are kept apart on purpose: where two of them disagree, there is something to fix.">{hasOverview(project) && <Go to="topology" target={{ show: 'overview' }}>Whole aircraft by subsystem</Go>}<Go to="health">Health of this project</Go></PageHead>

      <FourSteps installed={project.devices.length} />

      <ol className="phil-layers" aria-label="Layers">
        {LAYERS.map((l) => (
          <li key={l.id} className="panel">
            <h2>{l.name}</h2>
            <p className="phil-states">{l.states}</p>
            <p className="phil-question">{l.question}</p>
            <p className="secondary">{l.text}</p>
            {l.today && <p className="callout"><strong>In the workbench today.</strong> {l.today}</p>}
            <p className="phil-links">{l.screens.map((id) => <Go key={id} to={id}>{screenLabel(id)}</Go>)}</p>
          </li>
        ))}
      </ol>

      <Panel title="One signal, through every layer">
        {signal && lines ? (
          <>
            <label className="field phil-pick">
              <span>Signal</span>
              <select value={signal.id} onChange={(e) => setPicked(e.target.value)}>
                {signals.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <div className="scroll-x">
              <table className="t" style={{ minWidth: 480 }}>
                <thead><tr><th scope="col" style={{ width: '34%' }}>Layer</th><th scope="col">What it says about {signal.name}</th></tr></thead>
                <tbody>
                  {LAYERS.map((l) => (
                    <tr key={l.id}>
                      <th scope="row">{l.name}<div className="muted phil-small">{l.states}</div></th>
                      <td>{lines[l.id].map((x, i) => <div key={i} className={x.tone}>{x.text}</div>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="phil-links"><Go to="signals" param={signal.id}>Open {signal.name}</Go></p>
          </>
        ) : (
          <p className="muted">This project has no signals yet. They are entered with what an LRU sends, in step 1: <Go to="descriptions" target={{ show: 'describe' }}>{FIRST_ACTION}</Go>.</p>
        )}
      </Panel>

      <Panel title="When two layers disagree">
        <div className="scroll-x">
          <table className="t" style={{ minWidth: 480 }}>
            <thead><tr><th scope="col" style={{ width: '26%' }}>Between</th><th scope="col">What it means</th><th scope="col" style={{ width: '18%' }}>Where to look</th></tr></thead>
            <tbody>
              {GAPS.map((g) => (
                <tr key={g.between}>
                  <th scope="row">{g.between}</th>
                  <td>{g.means}</td>
                  <td className="phil-links">{g.look.length ? g.look.map((id) => <Go key={id} to={id}>{screenLabel(id)}</Go>) : <span className="muted">Outside the workbench</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Several LRUs of one kind">
        <p className="secondary phil-lead">Three air data computers send the same message. What they have in common is written once, and what differs stands with each of them.</p>
        <SharedDrawing />
        <div className="scroll-x">
          <table className="t" style={{ minWidth: 480 }}>
            <thead><tr><th scope="col" style={{ width: '20%' }}>Word</th><th scope="col">What it is</th><th scope="col" style={{ width: '38%' }}>When to use it</th></tr></thead>
            <tbody>{SHARED.map((x) => <tr key={x.name}><th scope="row">{x.name}</th><td>{x.is}</td><td>{x.when}</td></tr>)}</tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Around the layers">
        <dl className="phil-around">
          {AROUND.map((a) => <div key={a.name}><dt><Go to={a.screen}>{a.name}</Go></dt><dd className="secondary">{a.text}</dd></div>)}
        </dl>
      </Panel>
    </Page>
  );
}
