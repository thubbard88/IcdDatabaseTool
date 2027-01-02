import { useEffect, useRef, type ReactNode } from 'react';
import type { ScreenId, Show } from '../../core/places';
import { carriesChannels } from '../../core/protocols';
import { beginDraft } from '../lib/addSignalSession';
import { guideAt, openGuides, useDrafts } from '../lib/guided';
import { Go, navigate, type Route } from '../lib/router';
import { beginSheets } from '../lib/sheets/session';
import { FIRST_ACTION, STEPS } from '../lib/steps';
import { useView } from '../lib/useView';
import { host } from '../model/host';
import { isEmptyDesign, isEmptyProject } from '../../core/model/empty';
import { exampleProject } from '../model/sample';
import { redundantExample } from '../model/sampleRedundant';
import { useProject } from '../model/store';
import type { Project } from '../../core/model/types';
import { Editing } from './readOnly/Editing';

interface Need {
  title: string;
  text: ReactNode;
}

const describe = <Go to="descriptions" target={{ show: 'describe' }}>{FIRST_ACTION}</Go>;
const buses = <Go to="buses">Connections</Go>;
const devices = <Go to="devices">Installed LRUs</Go>;
const routing = <Go to="routing">Routing</Go>;

/** Said wherever devices are missing, or more than one kind of record: this makes them all in one go. */
const WITH_SIGNAL = 'For equipment designed in house, Add signal on the Signals screen also creates the message and the LRUs it needs.';

/** What a screen lacks before it can show anything, and what to create first. A screen that is not listed always has something to show. */
const NEEDS: Partial<Record<ScreenId, (p: Project) => Need | false>> = {
  signals: (p) => !p.signals.length && { title: 'No signals yet', text: <>Signals are entered with the LRU that sends them: {describe}, and enter what it sends. For equipment designed in house, create one here with Add signal.</> },
  messages: (p) => !p.messages.length && { title: 'No messages yet', text: <>A message is a group of signals that an LRU sends, entered with its description: {describe}. For equipment designed in house, create one here with Add message.</> },
  descriptions: (p) => isEmptyProject(p) && { title: 'No LRU descriptions yet', text: 'A description says what the specification of an LRU says: its part and ports, and what it sends and needs. Start with either, below. No bus or installed LRU is needed.' },
  devices: (p) => !p.devices.length && { title: 'No LRUs yet', text: <>An installed LRU is one unit in this aircraft. Describe it first from its specification: {describe}. Press Add LRU when it is described, or install it from its description.</> },
  buses: (p) => !p.buses.length && { title: 'No buses yet', text: p.devices.length ? 'Press Add bus to create the first one and connect LRUs to it.' : <>A bus joins ports of installed LRUs, so install them first on {devices}. Then press Add bus.</> },
  discretes: (p) => !p.discreteLinks.length && { title: 'No discretes yet', text: p.devices.length ? 'A discrete is a single wire between two LRUs.' : <>A discrete is a single wire between two LRUs, so install the LRUs first on {devices}.</> },
  analog: (p) => !p.buses.some(carriesChannels) && { title: 'No analog links yet', text: p.messages.length ? 'An analog link carries the numeric signals of one message, each as a voltage or a current. Add one for a message that has a sender and a receiver.' : <>An analog link carries the numeric signals of one message, so the message comes first. {WITH_SIGNAL}</> },
  connectors: (p) => !p.devices.length && { title: 'No LRUs to give connectors to', text: <>A connector belongs to an LRU, so create the LRUs first on {devices}. You can already add connector types to the library.</> },
  topology: (p) => !p.devices.length && !p.buses.length && { title: 'Nothing to draw yet', text: <>The diagram shows LRUs and the buses between them. Create LRUs on {devices} and add a bus on {buses}.</> },
  routing: (p) => (!p.messages.length || !p.devices.length) && { title: 'Nothing to route yet', text: <>Routing says which LRU sends each message and which are its receivers, so it needs both.{p.devices.length ? '' : <> Install LRUs on {devices}.</>}{p.messages.length ? '' : <> Messages are entered with the LRU that sends them: {describe}.</>}</> },
  endtoend: (p) => (!p.devices.length || !p.messages.length) && { title: 'Nothing to follow yet', text: <>A path takes a signal from one installed LRU to another. {describe}, install and connect it, then choose a receiver of what it sends, on {devices}.</> },
  timing: (p) => !p.realizations.length && { title: 'Nothing to time yet', text: <>A path needs a signal with a specified delay, in a message that is on a bus and has a receiver. {describe}, then install and connect it on {devices} and {buses}. {WITH_SIGNAL}</> },
  software: (p) => (!p.devices.length || !p.messages.length) && { title: 'Nothing to map yet', text: <>Software variables are mapped for each LRU, to the signals in the messages it handles. {p.devices.length ? '' : <>Install LRUs on {devices}. </>}{p.messages.length ? '' : <>Messages come with a description: {describe}. {WITH_SIGNAL}</>}</> },
  endpoints: (p) => isEmptyProject(p) && { title: 'No variables yet', text: <>A variable is what a program calls a signal. Endpoints can be added now. Their variables need signals: {describe}.</> },
  requirements: (p) => (!p.signals.length || !p.messages.length) && { title: 'No requirements to write yet', text: <>Requirements are written for signals that a message carries. {describe}, and enter what it sends.{p.messages.length ? '' : ` ${WITH_SIGNAL}`}</> },
  blocks: (p) => isEmptyProject(p) && { title: 'No blocks yet', text: 'This screen shows the software as blocks, and the lines between them. Blocks are beside what is described below, and need none of it.' },
  code: (p) => !p.realizations.length && { title: 'No code to generate yet', text: <>Code is generated for each bus from the messages on it. {p.messages.length ? '' : <>{describe}. </>}Install and connect it on {devices} and {buses}, then check the route on {routing}.</> },
  checks: (p) => isEmptyDesign(p) && { title: 'Nothing to check yet', text: <>Every rule passes here only because there are no records. Start with step 1: {describe}.</> },
  changes: (p) => !p.history.length && isEmptyDesign(p) && { title: 'Nothing to commit yet', text: <>Whatever you create shows up here for review. Start with step 1: {describe}.</> },
  baselines: (p) => !p.baselines.length && isEmptyDesign(p.committed) && { title: 'Nothing to release yet', text: <>A baseline freezes what has been committed. Create the first records, then commit them on <Go to="changes">Changes</Go>.</> },
};

/** Above a screen that has nothing to show yet: what to create first and, while the whole project is empty, the ways to begin. Not where something is being added: that says itself what comes next. */
export function StartHere({ route }: { route: Route }) {
  const { screen } = route;
  const { project, update, opening, source } = useProject();
  const [closed, setClosed] = useView('start-here/closed', false);
  useDrafts();
  const empty = isEmptyProject(project);
  const need = NEEDS[screen]?.(project);
  // The button goes away with the panel, so the focus moves to the screen it filled.
  const loaded = useRef(false);
  useEffect(() => {
    if (!loaded.current || empty) return;
    loaded.current = false;
    const heading = document.querySelector<HTMLElement>('main h1');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [empty]);
  // An ordinary edit: Undo takes it back and nothing is stored until Save. Asked again of the project as it is then, so it never replaces anything.
  const load = (example: () => Project) => () => {
    loaded.current = true;
    update((p) => (isEmptyProject(p) ? example() : p));
  };
  // A form asked for by name is what comes next, and stands alone.
  if (screen === 'descriptions' && (route.target?.show === 'describe' || route.target?.show === 'package')) return null;
  if ((!need && !empty) || guideAt(route) || (empty && openGuides(project).length)) return null;
  const at = { opening, folder: source.folder };
  const link = host();
  const toDescriptions = (show: Show) => navigate('descriptions', undefined, { show }, true);
  return (
    <section className="panel start-here" aria-labelledby="start-here">
      <h2 id="start-here">{need ? need.title : 'This project is empty'}</h2>
      {need && <p>{need.text}</p>}
      {empty && !closed && (
        <>
          <p className="secondary">An interface is built in four steps. The first needs only the specification of an LRU: no bus and no other LRU.</p>
          <ol className="start-steps" aria-label="The four steps">
            {Object.values(STEPS).map((name) => <li key={name}>{name}</li>)}
          </ol>
          <Editing>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => toDescriptions('describe')}>{FIRST_ACTION}</button>
            <button type="button" className="btn" title="Import the package of a supplier or of another project" onClick={() => toDescriptions('package')}>Use an existing description</button>
            {link && <button type="button" className="btn" title="The made-up Puffin P-212: a copy of it goes to a folder that you choose" onClick={() => link.postMessage({ type: 'openSample' })}>Open the sample aircraft</button>}
            <button type="button" className="btn" title="For equipment designed in house: from what a value means to its place on a bus" onClick={() => beginDraft(project, at, { screen })}>Start with a signal</button>
            <button type="button" className="btn" onClick={() => beginSheets(project, at, { screen })}>Import a spreadsheet</button>
            <button type="button" className="btn" onClick={load(exampleProject)}>Load the example project</button>
            <button type="button" className="btn" onClick={load(redundantExample)}>Load the example with redundant LRUs</button>
          </div>
          </Editing>
          <p className="secondary">The example is an invented air data system with its own history and baselines. The one with redundant LRUs is smaller: three air data computers share one description and one message, and four flight control computers each take their air data from one or two of them. FCC-1 and FCC-4 leave their second need unused, on purpose. Undo removes an example, and nothing is stored until you save.</p>
        </>
      )}
      {empty && <button type="button" className="btn" aria-expanded={!closed} onClick={() => setClosed(!closed)}>{closed ? 'Ways to start' : 'Hide the ways to start'}</button>}
    </section>
  );
}
