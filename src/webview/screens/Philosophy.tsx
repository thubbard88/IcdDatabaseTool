import { useMemo, useState } from 'react';
import { Page, PageHead, Panel } from '../components/ui';
import { SharedDrawing } from '../components/SharedDrawing';
import { AROUND, followable, GAPS, LAYERS, linesFor, SHARED } from '../lib/philosophy';
import { Go } from '../lib/router';
import { screenLabel } from '../lib/screens';
import { useProject } from '../model/store';
import './philosophy.css';

/** The opening page: what each layer means, before anything is edited in it. */
export function Philosophy() {
  const { project } = useProject();
  const signals = useMemo(() => followable(project), [project]);
  const [picked, setPicked] = useState<string>();
  const signal = signals.find((s) => s.id === picked) ?? signals[0];
  const lines = useMemo(() => (signal ? linesFor(project, signal.id) : undefined), [project, signal]);

  return (
    <Page>
      <PageHead title="Philosophy" lede="The workbench describes one system four times over, and each layer answers a different question. They are kept apart on purpose: where two of them disagree, there is something to fix."><Go to="health">Health of this project</Go></PageHead>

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
          <p className="muted">This project has no signals yet. Start in the Logical Layer: <Go to="signals">define the first signal</Go>.</p>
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
