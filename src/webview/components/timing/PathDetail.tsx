import { useId, type KeyboardEvent } from 'react';
import type { DelayPart } from '../../../core/delayModel';
import { beginRate } from '../../lib/changeRateSession';
import { beginFix } from '../../lib/fixLatencySession';
import { slowText, type ReceiverDelay } from '../../../core/endToEndDelay';
import { frameAddress, frameName, placeOf } from '../../../core/frames';
import { Go } from '../../lib/router';
import { sendersOf } from '../../../core/connections';
import { deviceById } from '../../../core/routing';
import { calledWithSource, definitionKey } from '../../../core/sources';
import { signalText, type TimingPath } from '../../../core/timing';
import { isUnresolved } from '../../../core/unresolved';
import { refKey, refOf, type PathRef } from '../../../core/timingSelection';
import { useProject } from '../../model/store';
import { TIMING_TABS, type TimingTab } from '../delays/useDelayView';
import { ChipGroup, Panel } from '../ui';
import { BudgetTab } from './BudgetTab';
import { BusTab } from './BusTab';
import { QuantizationTab, SamplingTab } from './ErrorTabs';
import { DelayOutcome, Status } from './Status';
import { TimingLab, type Trial } from './TimingLab';
import '../studioTabs.css';
import './timing.css';
import { Editing } from '../readOnly/Editing';

export interface PathDetailProps {
  result: ReceiverDelay;
  note?: string;
  finding?: string;
  paths: TimingPath[];
  trial?: Trial;
  tab: TimingTab;
  onTab: (tab: TimingTab) => void;
  terms: ReadonlySet<DelayPart>;
  onTerms: (terms: ReadonlySet<DelayPart>) => void;
  onPick: (ref: PathRef) => void;
  onTrial: (trial: Trial | undefined) => void;
}

/** One signal at one receiver: what it is, how it stands, and a tab for each question about it. */
export function PathDetail({ result: r, note, finding, paths, trial, tab, onTab, terms, onTerms, onPick, onTrial }: PathDetailProps) {
  const { project, opening, source } = useProject();
  const id = useId();
  const { path, receiver } = r;
  const { signal, message, realization, bus, frame } = path;
  const ref = refOf(r);
  const field = placeOf(frame.layout, signal.id)?.field.tag;
  const target = { ...ref, ...(field ? { field } : {}), ...(finding ? { finding } : {}) };
  const review = finding ? { finding } : undefined;
  const publishers = sendersOf(project, realization).map((d) => deviceById(project, d)!);
  // The same signal at the same receiver, from every LRU that sends this definition to it. The first path of each.
  const alike = path.source === undefined ? [] : paths.filter((x) => x.source !== undefined && x.signal.id === signal.id && x.receivers.includes(receiver) && definitionKey(project, x.message.id) === definitionKey(project, message.id));
  const sources = [...new Set(alike.map((x) => x.source!))];
  const pickSource = (source: string) => { const to = alike.find((x) => x.source === source)!; onPick({ realization: to.realization.id, frame: to.frame.id, signal: signal.id, receiver }); };
  const where = [...new Set([frameName(bus, frame), frameAddress(bus, frame)])].filter(Boolean).join(' ') || 'no frame ID';

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const at = TIMING_TABS.findIndex((t) => t.id === tab);
    const n = TIMING_TABS.length;
    const to = { ArrowRight: (at + 1) % n, ArrowLeft: (at + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onTab(TIMING_TABS[to].id);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  // A frame rate being tried goes along as the proposal.
  const changeRate = () => beginRate(project, { opening, folder: source.folder }, { screen: 'timing', param: signal.id, target: { ...ref, ...review, tab } }, { signal: signal.id, ref, rateHz: trial?.values.frameHz });
  const resolve = () => beginFix(project, { opening, folder: source.folder }, { screen: 'timing', param: signal.id, target: { ...ref, ...review, tab } }, { ref });
  const toCatalogue = () => {
    const list = document.getElementById('tl-catalogue');
    list?.scrollIntoView?.({ block: 'start' });
    list?.querySelector('input')?.focus({ preventScroll: true });
  };

  return (
    <>
      <Panel title={`${signalText(path)} to ${receiver}`} actions={<span className="row">{isUnresolved(r) && <Editing><button type="button" className="btn" onClick={resolve}>Resolve step by step</button></Editing>}<Editing><button type="button" className="btn" onClick={changeRate}>Change rate step by step</button></Editing><button type="button" className="btn tl-jump" onClick={toCatalogue}>Choose another path</button></span>}>
        <div className="tl-lab">
          <div className="tl-verdict"><Status outcome={r} /> <DelayOutcome outcome={r} />{r.limitMs === undefined && <span className="muted">No end-to-end limit, so there is no verdict</span>}</div>
          <dl className="tl-facts">
            <div><dt>Publisher and port</dt><dd>{publishers.length ? publishers.map((d) => `${d.id}, ${d.ports.filter((x) => x.bus === bus.name).map((x) => x.name).join(' and ') || 'no port'}`).join('; ') : <span className="warn">No publisher on this bus</span>}</dd></div>
            <div><dt>Bus</dt><dd><Go to="buses" param={bus.name} target={review}>{bus.name}</Go></dd></div>
            <div><dt>Message and frame</dt><dd>{calledWithSource(project, message)}, {where} <span className="mono muted">{realization.id}</span> <Go to="messages" param={message.id} target={target}>{field ? 'Locate field' : 'Open frame'}</Go></dd></div>
            <div><dt>Receiver</dt><dd><Go to="devices" param={receiver} target={{ receiver, ...review }}>{receiver}</Go></dd></div>
          </dl>
          {path.slow && <p className="callout error tl-note">{slowText(signal.latencyMs!, frame.rateHz)}</p>}
          {note && <p className="callout tl-note">{note} Choose another in the list of receivers.</p>}
          {sources.length > 1 && <ChipGroup label="Source" options={sources} value={path.source!} onChange={pickSource} />}
          {path.receivers.length > 1 && <ChipGroup label="Receiving LRU" options={path.receivers} value={receiver} onChange={(x) => onPick({ ...ref, receiver: x })} />}
        </div>
      </Panel>

      <div className="studio-tabs">
        <div role="tablist" aria-label="Timing of this path" className="tl-tabs" onKeyDown={onKey}>
          {TIMING_TABS.map((t) => (
            <button key={t.id} type="button" role="tab" id={`${id}-${t.id}`} aria-selected={t.id === tab} aria-controls={`${id}-panel-${t.id}`} tabIndex={t.id === tab ? 0 : -1} onClick={() => onTab(t.id)}>{t.label}</button>
          ))}
        </div>
      </div>
      {TIMING_TABS.map((t) => (
        <div key={t.id} role="tabpanel" id={`${id}-panel-${t.id}`} aria-labelledby={`${id}-${t.id}`} hidden={t.id !== tab} className="tl-tabpanel">
          {/* The trial values live in the lab, so it stays while another tab is open. */}
          {t.id === 'rates' ? <TimingLab key={refKey(ref)} shown={t.id === tab} result={r} paths={paths} onTrial={onTrial} />
            : t.id !== tab ? null
              : t.id === 'latency' ? <BudgetTab result={r} terms={terms} onTerms={onTerms} trying={!!trial} onRates={() => onTab('rates')} />
                : t.id === 'bus' ? <BusTab result={r} />
                  : t.id === 'sampling' ? <SamplingTab result={r} />
                    : <QuantizationTab result={r} target={target} />}
        </div>
      ))}
    </>
  );
}
