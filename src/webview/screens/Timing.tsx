import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { ScreenProps } from '../App';
import { ChipGroup, Page, PageHead, Panel } from '../components/ui';
import { AnalogPathRows } from '../components/analog/AnalogPathRows';
import { DELAY_EQUATIONS, NotConfigured } from '../components/DelayTable';
import { ReceiverDelays } from '../components/delays/ReceiverDelays';
import { StudioTabs } from '../components/StudioTabs';
import { RichText } from '../components/RichText';
import { ReportPanel } from '../components/report/ReportPanel';
import { PathChoices } from '../components/timing/PathChoices';
import { Status } from '../components/timing/Status';
import { analogDelays, limitedPaths } from '../lib/analogDelay';
import { TimingLab, type Trial } from '../components/timing/TimingLab';
import { TERMS } from '../lib/delayModel';
import { receiverDelays, type Outcome } from '../lib/endToEndDelay';
import type { Target } from '../lib/router';
import { frameSignals } from '../lib/frames';
import { useForgetOther } from '../lib/review';
import { list, messageById, signalById } from '../lib/routing';
import { addSamplingMethod, DEFAULT_METHOD, methodProblem, removeSamplingMethod, samplingMethods, updateSamplingMethod } from '../lib/sampling';
import { delayFaults, errorFaults, faultSentence } from '../lib/inputFaults';
import { analogOf, pathsOf } from '../lib/shared';
import { busOnly, marginText, outcomeTone, untimed, type TimingPath } from '../lib/timing';
import { refKey, refOf, selectPath } from '../lib/timingSelection';
import { pathKey } from '../lib/timingWhatIf';
import { useProject } from '../model/store';
import type { Project, SamplingMethod } from '../model/types';

type Mode = 'wait' | 'bus';
const MODES = [
  { value: 'wait' as const, label: 'Full path' },
  { value: 'bus' as const, label: 'Bus transfer only' },
];

const LEDE = 'How long each signal takes from publisher to receiver, against its latency limit. Computed from frame rates, bus settings, converter figures and the sampling of each LRU.';

/** "20 ms", "33.3 ms": whole numbers without a decimal. */
const ms = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1)) + ' ms';
const ms1 = (n: number) => n.toFixed(1) + ' ms';

const plainButton = { background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', fontWeight: 'inherit', textAlign: 'left' } as const;

/** Signals on a bus or an analog link with nothing to be judged against. */
const withoutLimit = (p: Project) => [...new Set(p.realizations.filter((r) => !r.example).flatMap((r) => [...r.frames.flatMap((f) => frameSignals(p, r, f).signalIds), ...(r.channels ?? []).map((c) => c.signalId)]))]
  .map((id) => signalById(p, id)).filter((s) => !!s && s.latencyMs === undefined).map((s) => s!.name);

/** Starts afresh for each link followed and each data folder opened, so no selection or trial value outlives what it was for. */
export function Timing({ param, target }: ScreenProps) {
  const { session } = useProject();
  return <TimingScreen key={JSON.stringify([session, param, target])} param={param} target={target} />;
}

function TimingScreen({ param, target }: ScreenProps) {
  const { project } = useProject();
  const [mode, setMode] = useState<Mode>('wait');
  const full = mode === 'wait';
  const [reporting, setReporting] = useState(target?.show === 'report');
  // Asked for again after it was closed.
  useEffect(() => { if (target?.show === 'report') setReporting(true); }, [target]);
  /** What is being tried in the lab, for the report to compare. */
  const [trial, setTrial] = useState<Trial>();
  const paths = pathsOf(project);
  const delays = useMemo(() => receiverDelays(paths), [paths]);
  /** Analog links have no bus time, so they are only in the full comparison. */
  const analog = useMemo(() => limitedPaths(analogOf(project)), [project]);
  const analogRows = useMemo(() => analogDelays(analog), [analog]);
  /** The path chosen here, which takes over from the link. */
  const [picked, setPicked] = useState<Target>();
  const selection = useMemo(() => (picked ? selectPath(project, paths, undefined, picked) : selectPath(project, paths, param, target)), [project, paths, param, target, picked]);
  const result = selection && 'result' in selection ? selection.result : undefined;
  const pick = (t: TimingPath) => setPicked(t.governing ? refOf(t.governing) : { realization: t.realization.id, frame: t.frame.id, signal: t.signal.id });

  const forgetOther = useForgetOther();
  const finding = target?.finding;
  // A link that leads to no path still says which message it was about.
  const linked = result ? undefined : project.realizations.find((r) => r.id === target?.realization);
  const message = result?.path.message ?? (linked && messageById(project, linked.messageId));
  // The field the link came from, for the way back, while its signal is still the one shown.
  const field = !picked && target?.signal === result?.path.signal.id ? target?.field : undefined;

  const outcome = (t: TimingPath) => (full ? t : busOnly(t));
  const outcomes: Outcome[] = [...paths.map(outcome), ...(full ? analog : [])];
  const count = (test: (t: Outcome) => boolean) => outcomes.filter(test).length;
  const over = count((t) => t.late);
  const incomplete = count((t) => !t.late && t.status === 'incomplete');
  const estimated = count((t) => !t.late && t.status === 'estimated');
  const parts = [
    over ? <span key="o" className="error">{over} of {outcomes.length} paths over their limit</span> : undefined,
    incomplete ? <span key="i" className="warn">{incomplete} of {outcomes.length} paths incomplete</span> : undefined,
    estimated ? <span key="e" className="warn">{estimated} of {outcomes.length} paths within their limit by estimate only</span> : undefined,
    outcomes.length && !over && !incomplete && !estimated ? <span key="a" className={full ? 'ok' : undefined}>{full ? `All ${outcomes.length} paths proven within their limit` : `Bus time is within the limit on all ${outcomes.length} paths`}</span> : undefined,
  ].filter((x) => !!x);
  const skipped = untimed(project);
  const unlimited = withoutLimit(project);

  return (
    <Page>
      {message && (
        <StudioTabs
          active="timing" message={message} at={result ? { ...refOf(result), ...(field ? { field } : {}), finding } : { realization: linked!.id, finding }}
          onLeave={(to) => { if (to === 'checks') forgetOther(finding); }}
        />
      )}
      <PageHead title="Timing and latency" lede={LEDE}>
        <button type="button" className="btn" aria-expanded={reporting} onClick={() => setReporting(!reporting)}>Generate latency report</button>
      </PageHead>
      {reporting && <ReportPanel candidate={trial} busOnlyShown={!full} onClose={() => setReporting(false)} />}
      {selection && 'problem' in selection && <PathChoices problem={selection.problem} choices={selection.choices} onPick={setPicked} />}
      {result && <TimingLab key={refKey(refOf(result))} result={result} note={selection && 'result' in selection ? selection.note : undefined} finding={target?.finding} paths={paths} onPick={setPicked} onTrial={setTrial} />}

      <Panel title="Signal paths" note={<span className="row">{parts}</span>}>
        <ChipGroup label="What the margin in this table counts" options={MODES} value={mode} onChange={setMode} />
        <p className={full ? 'secondary' : 'callout warn'} style={{ margin: '10px 0', fontSize: 13 }}>
          {full
            ? 'Limit minus the full delay to the slowest receiver, which is named.'
            : 'Partial comparison: limit minus bus access and transmission only. It leaves out the waits at both ends, so it says nothing about end-to-end compliance. Only this table changes. The comparison above and the receiver table below still count the full path.'}
          {!full && analog.length > 0 && ' Analog links have no bus time and are not listed here.'}
        </p>
        <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label="Signal paths">
          <table className="t" style={{ minWidth: 920 }}>
            <thead>
              <tr>
                <th scope="col">Signal</th>
                <th scope="col">Path</th>
                <th scope="col">{TERMS.send.label}</th>
                <th scope="col">Bus access + transmission</th>
                <th scope="col">Receiver sampling + reconstruction</th>
                <th scope="col">Limit</th>
                <th scope="col">{full ? TERMS.margin.label : 'Limit minus bus time'}</th>
                <th scope="col">Slowest receiver</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {paths.map((t) => {
                const isSel = !!result && pathKey(result.path) === pathKey(t);
                const g = t.governing;
                const s = g?.sampling;
                const unset = t.results.find((r) => r.missing.length);
                return (
                  <tr key={pathKey(t)} className={isSel ? 'selected' : undefined} onClick={() => pick(t)} style={{ cursor: 'pointer' }}>
                    <th scope="row">
                      <button type="button" style={plainButton} aria-pressed={isSel} onClick={(e) => { e.stopPropagation(); pick(t); }}>
                        {t.signal.name}
                      </button>
                    </th>
                    <td>{t.bus.name} to {t.receivers.length ? t.receivers.join(', ') : 'no receiver'}</td>
                    <td className="mono">{full ? ms(t.waitMs) : 'not counted'}</td>
                    <td className="mono">{t.busMs === undefined ? <span className="error">No limit</span> : ms1(t.busMs)}</td>
                    <td className="mono">{!full ? 'not counted' : !s ? 'No receiver' : unset ? <NotConfigured receiver={unset.receiver} text={unset.sampling.rateInvalid || (unset.sampling.choice.method && !unset.sampling.methodMs) ? 'Invalid input' : unset.sampling.rateHz ? 'Unknown method' : 'Not configured'} /> : ms1(s.sampleMs!.worst + s.methodMs!.worst)}</td>
                    <td className="mono">{ms(t.limitMs)}</td>
                    <td className="mono"><span className={full ? outcomeTone(t) : busOnly(t).late ? 'error' : undefined}>{marginText(outcome(t))}</span></td>
                    <td>{!g ? 'None' : t.busMs === undefined ? 'Not known' : <>{g.receiver}{t.status === 'incomplete' && <span className="muted"> on known figures</span>}</>}</td>
                    <td><Status outcome={outcome(t)} partial={!full} /></td>
                  </tr>
                );
              })}
              {full && <AnalogPathRows paths={analog} />}
              {outcomes.length === 0 && (
                <tr><td colSpan={9} className="muted">No signal with a latency limit is carried on a bus.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {skipped.length > 0 && <p className="warn" style={{ marginTop: 10, fontSize: 13 }}>Not timed: {[...new Set(skipped.map((x) => `${x.signal.name}, because ${x.reason}`))].join('; ')}.</p>}
        {unlimited.length > 0 && <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>Not listed, because they have no latency limit: {list(unlimited)}.</p>}
      </Panel>

      <ReceiverDelays delays={delays} analog={analogRows} />
      <Methods />
      <Panel title="How it is computed">
        <RichText source={DELAY_EQUATIONS} />
      </Panel>
    </Page>
  );
}

const num = (text: string) => (text.trim() === '' ? NaN : Number(text));
const factor = (n: number) => Number(n.toPrecision(3)).toString();

const NEW_METHOD = { label: '', summary: '', dn: '0', dw: '0', order: '1', en: '0.5', ew: '1' };

/** The sampling methods on offer, and a form to add one of the project's own or change it. */
function Methods() {
  const { project, update } = useProject();
  const [adding, setAdding] = useState(false);
  /** The method being changed. Without one, the form adds one. */
  const [editing, setEditing] = useState<string>();
  const [f, setF] = useState(NEW_METHOD);
  const [tried, setTried] = useState(false);
  const draft = { label: f.label, summary: f.summary.trim(), delay: { nominal: num(f.dn), worst: num(f.dw) }, error: { order: (f.order === '2' ? 2 : 1) as 1 | 2, nominal: num(f.en), worst: num(f.ew) } };
  const problem = methodProblem(project, draft, editing);
  const close = () => { setAdding(false); setEditing(undefined); setTried(false); setF(NEW_METHOD); };
  const change = (m: SamplingMethod) => {
    setF({ label: m.label, summary: m.summary, dn: String(m.delay.nominal), dw: String(m.delay.worst), order: String(m.error.order), en: String(m.error.nominal), ew: String(m.error.worst) });
    setEditing(m.id);
    setTried(true);
    setAdding(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem) return;
    update((p) => (editing ? updateSamplingMethod(p, editing, draft) : addSamplingMethod(p, draft)));
    close();
  };
  const box = (key: keyof typeof f, label: string, width = 110) => (
    <label className="field" style={{ flex: `0 1 ${width}px` }}>
      <span>{label}</span>
      <input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
    </label>
  );
  return (
    <Panel title="Sampling methods" actions={<button type="button" className="btn" aria-expanded={adding} onClick={() => (adding ? close() : setAdding(true))}>Add method</button>}>
      {adding && (
        <form onSubmit={submit} noValidate aria-label={editing ? 'Change sampling method' : 'Add sampling method'} style={{ marginBottom: 14, paddingBottom: 14, borderBottom: '1px solid var(--line)' }}>
          <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
            {box('label', 'Name', 200)}
            {box('dn', 'Delay, nominal (samples)', 150)}
            {box('dw', 'Delay, worst (samples)', 150)}
            <label className="field">
              <span>Error grows with</span>
              <select value={f.order} onChange={(e) => setF({ ...f, order: e.target.value })}>
                <option value="1">Speed of change (n = 1)</option>
                <option value="2">Bends in the signal (n = 2)</option>
              </select>
            </label>
            {box('en', 'Error factor, average', 150)}
            {box('ew', 'Error factor, largest', 150)}
            {box('summary', 'What it does', 260)}
            <button type="submit" className="btn primary">{editing ? 'Save' : 'Add'}</button>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
          {tried && problem && <p className="error" role="alert" style={{ marginTop: 8, fontSize: 13 }}>{problem}</p>}
        </form>
      )}
      <div className="scroll-x">
        <table className="t" style={{ minWidth: 760 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '24%' }}>Method</th><th scope="col">What it does</th>
              <th scope="col" style={{ width: '13%' }}>Delay, samples</th><th scope="col" style={{ width: '17%' }}>Error factor c, average / largest</th>
              <th scope="col" style={{ width: '9%' }}>Used by</th>
            </tr>
          </thead>
          <tbody>
            {samplingMethods(project).map((m) => {
              const users = project.devices.filter((d) => (d.sampling?.method || DEFAULT_METHOD) === m.id).map((d) => d.id);
              return (
                <tr key={m.id}>
                  <th scope="row">{m.label}{m.custom && <div className="muted">Added by this project</div>}</th>
                  <td>{m.summary || <span className="muted">—</span>}</td>
                  <td className="mono">{factor(m.delay.nominal)} / {factor(m.delay.worst)}</td>
                  <td className="mono">{factor(m.error.nominal)} / {factor(m.error.worst)}, n = {m.error.order}{[...delayFaults(m), ...errorFaults(m)].map((x) => <div key={x.field} className="error">{faultSentence(x)}</div>)}</td>
                  <td>
                    {users.length ? users.join(', ') : <span className="muted">None</span>}
                    {m.custom && <div className="row" style={{ gap: 6 }}><button type="button" className="btn" style={{ minHeight: 26, padding: '1px 8px', marginTop: 4 }} aria-label={`Change ${m.label}`} onClick={() => change(m)}>Change</button><button type="button" className="btn danger" style={{ minHeight: 26, padding: '1px 8px', marginTop: 4 }} aria-label={`Remove ${m.label}`} onClick={() => { if (editing === m.id) close(); update((p) => removeSamplingMethod(p, m.id)); }}>Remove</button></div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
