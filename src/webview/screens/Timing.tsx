import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { Page, PageHead, Panel } from '../components/ui';
import { AnalogPathRows } from '../components/analog/AnalogPathRows';
import { DELAY_EQUATIONS, NoSpecifiedDelay, NotConfigured } from '../components/DelayTable';
import { TIMING_TABS, useReturnPlace, useShown, type TimingTab } from '../components/delays/useDelayView';
import { ReceiverDelays } from '../components/delays/ReceiverDelays';
import { Paged } from '../components/Paged';
import { StudioTabs } from '../components/StudioTabs';
import { RichText } from '../components/RichText';
import { ReportPanel } from '../components/report/ReportPanel';
import { PathChoices } from '../components/timing/PathChoices';
import { Status } from '../components/timing/Status';
import { analogDelays, timedPaths } from '../../core/analogDelay';
import { PathDetail } from '../components/timing/PathDetail';
import { SamplingMethods } from '../components/timing/SamplingMethods';
import type { Trial } from '../components/timing/TimingLab';
import { FixLatency } from '../components/fixLatency/FixLatency';
import { FIX_LATENCY } from '../lib/fixLatencySession';
import { TERMS, type DelayPart } from '../../core/delayModel';
import { hasDelay, receiverDelays, slowText, type Outcome } from '../../core/endToEndDelay';
import { frameSignals } from '../../core/frames';
import { pagesOf } from '../lib/pages';
import { useForgetOther } from '../lib/review';
import { Go } from '../lib/router';
import { connectionsOf } from '../../core/connections';
import { list, messageById, signalById } from '../../core/routing';
import { isShared, messageText } from '../../core/sources';
import { analogOf, pathsOf, untimedOf } from '../../core/shared';
import { delayText, marginText, outcomeTone, type TimingPath } from '../../core/timing';
import { findResult, refKey, refOf, selectPath, type PathRef } from '../../core/timingSelection';
import { pathKey } from '../../core/timingWhatIf';
import { useProject } from '../model/store';
import type { Project } from '../../core/model/types';

const LEDE = 'How long each signal takes from a new value at the publisher to its use at each receiver: the specified delay of the publisher, the wait for the bus, the transmission and the receiver’s sampling. Signals with an end-to-end limit are held against it.';

/** "20 ms", "33.3 ms": whole numbers without a decimal. */
const ms = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1)) + ' ms';
const ms1 = (n: number) => n.toFixed(1) + ' ms';

const plainButton = { background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', fontWeight: 'inherit', textAlign: 'left' } as const;

/** Signals on a bus or an analog link whose delay is not worked out. */
const withoutDelay = (p: Project) => [...new Set(p.realizations.filter((r) => !r.example).flatMap((r) => [...r.frames.flatMap((f) => frameSignals(p, r, f).signalIds), ...(r.channels ?? []).map((c) => c.signalId)]))]
  .map((id) => signalById(p, id)).filter((s) => !!s && !hasDelay(s)).map((s) => s!.name);

/** Receivers that one of several sources does not reach. A path from another source does not stand in for it. */
const undelivered = (p: Project) => p.messages.filter((m) => isShared(p, m.id)).flatMap((m) => {
  const lost = connectionsOf(p, m.id).routes.filter((r) => !r.paths.length).map((r) => r.receiver);
  return lost.length ? [{ message: m, lost }] : [];
});

/** Starts afresh for each link followed and each data folder opened, so no selection or trial value outlives what it was for. */
export function Timing({ param, target }: ScreenProps) {
  const { session } = useProject();
  if (param === FIX_LATENCY) return <FixLatency target={target} />;
  return <TimingScreen key={JSON.stringify([session, param, target])} param={param} target={target} />;
}

function TimingScreen({ param, target }: ScreenProps) {
  const { project } = useProject();
  const [reporting, setReporting] = useState(target?.show === 'report');
  // Asked for again after it was closed.
  useEffect(() => { if (target?.show === 'report') setReporting(true); }, [target]);
  /** What is being tried in the lab, for the report to compare. */
  const [trial, setTrial] = useState<Trial>();
  const paths = pathsOf(project);
  const delays = useMemo(() => receiverDelays(paths), [paths]);
  const analog = useMemo(() => timedPaths(analogOf(project)), [project]);
  const analogRows = useMemo(() => analogDelays(analog), [analog]);
  const { shown, returning, keep } = useShown();
  /** The path chosen here, which takes over from the link. Coming back, it is the one that was open. */
  const [picked, setPicked] = useState<Partial<PathRef> | undefined>(() => (returning && shown.path && findResult(delays, shown.path) ? shown.path : undefined));
  /** What a finding asks for is a comparison of rates. */
  const [tab, setTab] = useState<TimingTab>(() => TIMING_TABS.find((x) => x.id === target?.tab)?.id ?? (returning ? shown.tab : target?.finding ? 'rates' : 'latency'));
  const [terms, setTerms] = useState<ReadonlySet<DelayPart>>(shown.terms);
  const root = useRef<HTMLDivElement>(null);
  const notePlace = useReturnPlace(root);
  const selection = useMemo(() => (picked ? selectPath(project, paths, undefined, picked) : selectPath(project, paths, param, target)), [project, paths, param, target, picked]);
  const result = selection && 'result' in selection ? selection.result : undefined;
  const path = result && refKey(refOf(result));
  useEffect(() => { keep({ ...(result ? { path: refOf(result) } : {}), tab, terms }); }, [keep, path, tab, terms]);
  const pick = (t: TimingPath) => setPicked(t.governing ? refOf(t.governing) : { realization: t.realization.id, frame: t.frame.id, signal: t.signal.id });

  const forgetOther = useForgetOther();
  const finding = target?.finding;
  // A link that leads to no path still says which message it was about.
  const linked = result ? undefined : project.realizations.find((r) => r.id === target?.realization);
  const message = result?.path.message ?? (linked && messageById(project, linked.messageId));
  // The field the link came from, for the way back, while its signal is still the one shown.
  const field = !picked && target?.signal === result?.path.signal.id ? target?.field : undefined;

  const outcomes: Outcome[] = [...paths, ...analog];
  const limited = outcomes.filter((t) => t.limitMs !== undefined);
  const count = (test: (t: Outcome) => boolean) => outcomes.filter(test).length;
  const slow = [...paths, ...analog].filter((t) => t.slow).length;
  const over = count((t) => t.late && t.status !== 'overloaded');
  const stuck = count((t) => t.status === 'overloaded');
  const incomplete = count((t) => !t.late && t.status === 'incomplete');
  const estimated = limited.filter((t) => !t.late && t.status === 'estimated').length;
  const parts = [
    over ? <span key="o" className="error">{over} of {outcomes.length} paths over their end-to-end limit</span> : undefined,
    stuck ? <span key="b" className="error">{stuck} of {outcomes.length} paths on an overloaded link</span> : undefined,
    slow ? <span key="s" className="error">{slow} of {outcomes.length} paths updated too slowly for their specified delay</span> : undefined,
    incomplete ? <span key="i" className="warn">{incomplete} of {outcomes.length} paths incomplete</span> : undefined,
    estimated ? <span key="e" className="warn">{estimated} of {outcomes.length} paths within their limit by estimate only</span> : undefined,
    limited.length && !over && !stuck && !slow && !incomplete && !estimated ? <span key="a" className="ok">{limited.length === outcomes.length ? `All ${limited.length} paths proven within their end-to-end limit` : `All ${limited.length} paths with an end-to-end limit proven within it`}</span> : undefined,
    limited.length < outcomes.length ? <span key="n" className="muted">{outcomes.length - limited.length} of {outcomes.length} paths without an end-to-end limit</span> : undefined,
  ].filter((x) => !!x);
  const skipped = untimedOf(project);
  const unlimited = useMemo(() => withoutDelay(project), [project]);
  const missing = useMemo(() => undelivered(project), [project]);
  const [turned, setTurned] = useState(0);
  const pages = pagesOf([paths.length, analog.length].filter((n) => n > 0));
  const page = Math.min(turned, pages.length - 1);
  const slices = pages[page].map((x) => ({ ...x, analog: x.group === 1 || !paths.length }));

  return (
    <Page>
      {message && (
        <StudioTabs
          active="timing" message={message} at={result ? { ...refOf(result), ...(field ? { field } : {}), finding } : { realization: linked!.id, finding }}
          onLeave={(to) => { if (to === 'checks') forgetOther(finding); }}
        />
      )}
      <PageHead title="Timing" lede={LEDE}>
        <button type="button" className="btn" aria-expanded={reporting} onClick={() => setReporting(!reporting)}>Generate latency report</button>
      </PageHead>
      {reporting && <ReportPanel candidate={trial} onClose={() => setReporting(false)} />}
      <div ref={root} className="tl-root" onClickCapture={notePlace}>
        <div className="tl-panes">
          <div className="tl-shown">
            {selection && 'problem' in selection && <PathChoices problem={selection.problem} choices={selection.choices} onPick={setPicked} />}
            {result
              ? <PathDetail result={result} note={selection && 'result' in selection ? selection.note : undefined} finding={finding} paths={paths} trial={trial} tab={tab} onTab={setTab} terms={terms} onTerms={setTerms} onPick={setPicked} onTrial={setTrial} />
              : <SamplingMethods />}
          </div>
          <div className="tl-catalogue" id="tl-catalogue">
            <ReceiverDelays delays={delays} analog={analogRows} selected={path} onSelect={setPicked} />
          </div>
        </div>

        <Panel title="Signal paths" note={<span className="row">{parts}</span>}>
          <details className="tl-more">
            <summary>Every path with its slowest receiver</summary>
            <p className="secondary" style={{ margin: '10px 0', fontSize: 13 }}>
              The delay is to the slowest receiver, which is named. The margin is the end-to-end limit minus that delay, for signals that have a limit.
            </p>
            <Paged what="signal paths" pages={pages} page={page} onPage={setTurned}>
            <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label="Signal paths">
              <table className="t" style={{ minWidth: 1000 }}>
                <thead>
                  <tr>
                    <th scope="col">Signal</th>
                    <th scope="col">Path</th>
                    <th scope="col">{TERMS.specified.label}</th>
                    <th scope="col">Bus access + transmission</th>
                    <th scope="col">Receiver sampling + reconstruction</th>
                    <th scope="col">Slowest delay</th>
                    <th scope="col">End-to-end limit</th>
                    <th scope="col">{TERMS.margin.label}</th>
                    <th scope="col">Slowest receiver</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {slices.filter((x) => !x.analog).flatMap((x) => paths.slice(x.from, x.to)).map((t) => {
                    const isSel = !!result && pathKey(result.path) === pathKey(t);
                    const g = t.governing;
                    const s = g?.sampling;
                    const unset = t.results.find((r) => r.sampling.missing.length);
                    return (
                      <tr key={pathKey(t)} className={isSel ? 'selected' : undefined} onClick={() => pick(t)} style={{ cursor: 'pointer' }}>
                        <th scope="row">
                          <button type="button" style={plainButton} aria-pressed={isSel} onClick={(e) => { e.stopPropagation(); pick(t); }}>
                            {t.signal.name}
                          </button>
                        </th>
                        <td>{t.bus.name}{t.source !== undefined && ` from ${t.source}`} to {t.receivers.length ? t.receivers.join(', ') : 'no receiver'}</td>
                        <td className="mono">{t.specifiedMs === undefined ? <NoSpecifiedDelay signal={t.signal} /> : ms(t.specifiedMs)}{t.slow && <div className="error" title={slowText(t.specifiedMs!, t.frame.rateHz)}>{t.frame.rateHz} Hz is too slow</div>}</td>
                        <td className="mono">{t.busMs === undefined ? <span className="error">No limit</span> : ms1(t.busMs)}</td>
                        <td className="mono">{!s ? 'No receiver' : unset ? <NotConfigured receiver={unset.receiver} text={unset.sampling.rateInvalid || (unset.sampling.choice.method && !unset.sampling.methodMs) ? 'Invalid input' : unset.sampling.rateHz ? 'Unknown method' : 'Not configured'} /> : ms1(s.sampleMs!.worst + s.methodMs!.worst)}</td>
                        <td className="mono">{delayText(t)}</td>
                        <td className="mono">{t.limitMs === undefined ? <span className="muted">Not set</span> : ms(t.limitMs)}</td>
                        <td className="mono">{t.limitMs === undefined ? <span className="muted">—</span> : <span className={outcomeTone(t)}>{marginText(t)}</span>}</td>
                        <td>{!g ? 'None' : t.busMs === undefined ? 'Not known' : <>{g.receiver}{t.status === 'incomplete' && <span className="muted"> on known figures</span>}</>}</td>
                        <td><Status outcome={t} /></td>
                      </tr>
                    );
                  })}
                  <AnalogPathRows paths={slices.filter((x) => x.analog).flatMap((x) => analog.slice(x.from, x.to))} />
                  {outcomes.length === 0 && (
                    <tr><td colSpan={10} className="muted">No signal with a specified delay is carried on a bus.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            </Paged>
          </details>
          {missing.length > 0 && <p className="error" style={{ marginTop: 10, fontSize: 13 }}>Not delivered, so there is no delay: {missing.map(({ message: m, lost }, i) => <Fragment key={m.id}>{i > 0 && '; '}<Go to="routing" param={m.id}>{messageText(project, m)}</Go> to {list(lost)}</Fragment>)}.</p>}
          {skipped.length > 0 && <p className="warn" style={{ marginTop: 10, fontSize: 13 }}>Not timed: {[...new Set(skipped.map((x) => `${x.signal.name}, because ${x.reason}`))].join('; ')}.</p>}
          {unlimited.length > 0 && <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>Not listed, because they have no specified delay: {list(unlimited)}.</p>}
        </Panel>

        <Panel title="How it is computed">
          <details className="tl-more">
            <summary>Equations and assumptions</summary>
            <RichText source={DELAY_EQUATIONS} />
          </details>
        </Panel>
      </div>
    </Page>
  );
}
