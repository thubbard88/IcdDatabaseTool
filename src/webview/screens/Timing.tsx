import { useMemo, useState, type FormEvent } from 'react';
import type { ScreenProps } from '../App';
import { ChipGroup, Columns, KeyValue, Page, PageHead, Panel } from '../components/ui';
import { DELAY_EQUATIONS, DelayTable } from '../components/DelayTable';
import { RichText } from '../components/RichText';
import { receiverDelays } from '../lib/endToEndDelay';
import { Go } from '../lib/router';
import { addSamplingMethod, methodProblem, removeSamplingMethod, samplingMethods } from '../lib/sampling';
import { publishersOf } from '../lib/routing';
import { marginMs, signedMs, timingPaths, verdict, type TimingPath } from '../lib/timing';
import { pathKey, whatIfFaster } from '../lib/timingWhatIf';
import { useProject } from '../model/store';

type Mode = 'wait' | 'bus';
const MODES = [
  { value: 'wait' as const, label: 'Latency includes the wait to send' },
  { value: 'bus' as const, label: 'Bus transfer only' },
];

const LEDE = 'Age of each signal when the receiver uses it, nominal and slowest case, against its latency requirement. Computed from message rates, bus settings and each LRU\'s sampling.';
const PROCESSING_NOTE = 'Processing times are not included until both devices supply them.';
const HOW = 'Wait to send is one full period. On the bus, where every frame has a known priority, is a proven bound: this frame, one lower-priority frame already sending, and every higher-priority frame as often as it can recur. Elsewhere it is an estimate: this frame or word plus every other one going first once, which frames that recur can exceed. Sampling is the wait for the slowest receiver\'s next sample plus the delay of its sampling method.';

/** "20 ms", "33.3 ms": whole numbers without a decimal. */
const ms = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1)) + ' ms';
const ms1 = (n: number) => n.toFixed(1) + ' ms';
const unit = (t: TimingPath) => (t.bus.protocol === 'ARINC 429' ? 'word' : 'frame');

/** Signed margin with a text cue, so colour is not the only signal. */
function Margin({ value }: { value: number }) {
  return value < 0
    ? <span className="error">{signedMs(value)}, over</span>
    : <span className="ok">{signedMs(value)}</span>;
}

const BASIS = { bounded: 'Bound', unknown: 'Estimate', overload: 'No limit' } as const;
function Basis({ path }: { path: TimingPath }) {
  return <span className={path.bound.status === 'bounded' ? 'ok' : path.bound.status === 'overload' ? 'error' : 'warn'} title={path.bound.status === 'bounded' ? undefined : path.bound.reason}>{BASIS[path.bound.status]}</span>;
}

/** A total compared with its limit, coloured and labelled when over. */
function Total({ value, limit }: { value: number; limit: number }) {
  return value > limit
    ? <span className="mono error">{ms1(value)}, over limit</span>
    : <span className="mono ok">{ms1(value)}</span>;
}

const plainButton = { background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', fontWeight: 'inherit', textAlign: 'left' } as const;

export function Timing({ param }: ScreenProps) {
  const { project } = useProject();
  const [mode, setMode] = useState<Mode>('wait');
  const includeWait = mode === 'wait';
  const paths = useMemo(() => timingPaths(project), [project]);
  const delays = useMemo(() => receiverDelays(project, paths), [project, paths]);

  // Initial selection: the signal named in the URL, else the first path over its limit, else the tightest margin.
  const [picked, setPicked] = useState<string | undefined>(() => {
    const fromParam = param ? paths.find((t) => t.signal.id === param) : undefined;
    const over = paths.find((t) => marginMs(t, true) < 0);
    const tightest = [...paths].sort((a, b) => marginMs(a, true) - marginMs(b, true))[0];
    const t = fromParam ?? over ?? tightest;
    return t && pathKey(t);
  });
  const selected = paths.find((t) => pathKey(t) === picked) ?? paths[0];

  const tally = (...vs: string[]) => paths.filter((t) => vs.includes(verdict(t, includeWait))).length;
  const over = tally('late', 'estimated-late', 'overload');
  const estimated = tally('estimated');
  const summary = over
    ? <span className="error">{over} of {paths.length} paths over their limit</span>
    : estimated
      ? <span className="warn">{estimated} of {paths.length} paths within their limit by estimate only</span>
      : <span className="ok">All {paths.length} paths proven within their limit</span>;

  return (
    <Page>
      <PageHead title="Timing and latency" lede={LEDE} />
      <Columns
        main={
          <Panel title="Signal paths" note={summary}>
            <div style={{ marginBottom: 10 }}>
              <ChipGroup label="What latency counts" options={MODES} value={mode} onChange={setMode} />
            </div>
            <div className="scroll-x">
              <table className="t" style={{ minWidth: 720 }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '20%' }}>Signal</th>
                    <th scope="col" style={{ width: '19%' }}>Path</th>
                    <th scope="col" style={{ width: '12%' }}>Wait to send</th>
                    <th scope="col" style={{ width: '11%' }}>On the bus</th>
                    <th scope="col" style={{ width: '10%' }}>Sampling</th>
                    <th scope="col" style={{ width: '8%' }}>Limit</th>
                    <th scope="col" style={{ width: '13%' }}>Margin</th>
                    <th scope="col" style={{ width: '9%' }}>Basis</th>
                  </tr>
                </thead>
                <tbody>
                  {paths.map((t) => {
                    const key = pathKey(t);
                    const isSel = selected !== undefined && key === pathKey(selected);
                    return (
                      <tr key={key} className={isSel ? 'selected' : undefined} onClick={() => setPicked(key)} style={{ cursor: 'pointer' }}>
                        <th scope="row">
                          <button type="button" style={plainButton} aria-pressed={isSel} onClick={() => setPicked(key)}>
                            {t.signal.name}
                          </button>
                        </th>
                        <td>{t.bus.name} to {t.receivers.length ? t.receivers.join(', ') : 'no receiver'}</td>
                        <td className="mono">{includeWait ? ms(t.waitMs) : 'not counted'}</td>
                        <td className="mono">{t.bound.status === 'overload' ? 'no limit' : ms1(t.busMs)}</td>
                        <td className="mono">{!includeWait ? 'not counted' : t.samplingMs ? ms1(t.samplingMs) : '—'}</td>
                        <td className="mono">{ms(t.limitMs)}</td>
                        <td className="mono">{t.bound.status === 'overload' ? <span className="error">No limit</span> : <Margin value={marginMs(t, includeWait)} />}</td>
                        <td><Basis path={t} /></td>
                      </tr>
                    );
                  })}
                  {paths.length === 0 && (
                    <tr><td colSpan={8} className="muted">No signal with a latency limit is carried on a bus.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        }
        aside={selected && <Aside path={selected} />}
      />
      <Panel title="End-to-end delay by receiver" note="Nominal / worst case">
        <DelayTable rows={delays} />
        <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>
          Each LRU's sampling method and sample rate are set on its <Go to="devices">Devices</Go> page.
        </p>
      </Panel>
      <Methods />
      <Panel title="How it is computed">
        <RichText source={DELAY_EQUATIONS} />
      </Panel>

    </Page>
  );
}

function Aside({ path: t }: { path: TimingPath }) {
  const { project } = useProject();
  const publisher = publishersOf(project, t.message)[0];
  const receiver = t.receivers[0];
  const total = t.waitMs + t.busMs + t.samplingMs;
  const whatIf = useMemo(() => whatIfFaster(project, t), [project, t]);
  const what = t.frame.label ? `label ${t.frame.label} of ${t.message.name}` : t.message.name;

  return (
    <>
      <Panel title={`${t.signal.name} to ${receiver ?? t.bus.name}`}>
        <KeyValue
          rows={[
            [`${publisher ?? 'Publisher'} processing`, undefined],
            [`Wait for next ${unit(t)}, ${t.frame.rateHz} Hz`, <span className="mono">{ms1(t.waitMs)}</span>],
            [`Other ${t.bus.name} ${unit(t)}s ahead`, <span className="mono">{ms1(t.busMs - t.frameMs)}</span>],
            [`${unit(t) === 'word' ? 'Word' : 'Frame'} on the wire, ${t.frameBits} bits`, <span className="mono">{ms1(t.frameMs)}</span>],
            ['Receiver sampling, slowest receiver', <span className="mono">{ms1(t.samplingMs)}</span>],
            [`${receiver ?? 'Receiver'} read and scale`, undefined],
            ['Known total', <Total value={total} limit={t.limitMs} />],
            ['Limit', <span className="mono">{ms(t.limitMs)}</span>],
            ['Basis', <Basis path={t} />],
          ]}
        />
        {t.bound.status !== 'bounded' && <p className={t.bound.status === 'overload' ? 'error' : 'warn'} style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>{t.bound.reason}{t.bound.status === 'unknown' ? ' The time on the bus is an estimate, not a limit.' : ''}</p>}
        <p className="secondary" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>{PROCESSING_NOTE}</p>
      </Panel>

      {whatIf ? (
        <Panel title={`If ${what} ran at ${whatIf.rateHz} Hz`} note={whatIf.conflicts.length ? <span className="error">Not feasible</span> : <span className="ok">Feasible</span>}>
          {whatIf.conflicts.map((c) => <p key={c} className="error" style={{ marginBottom: 8, fontSize: 13 }}>{c}</p>)}
          <KeyValue
            rows={[
              ['Known total', <Total value={whatIf.totalMs} limit={whatIf.path.limitMs} />],
              ['Left for processing', <span className={'mono' + (whatIf.leftMs < 0 ? ' error' : '')}>{whatIf.leftMs < 0 ? 'None, ' + ms1(-whatIf.leftMs) + ' over' : ms1(whatIf.leftMs)}</span>],
              [`${t.bus.name} load`, <span className="mono">{whatIf.loadBefore} to {whatIf.loadAfter}</span>],
            ]}
          />
          <p className="secondary" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>
            {whatIf.conflicts.length ? 'This would meet the limit on paper only. No standard rate both meets it and fits the bus.' : <Go to="messages" param={t.message.id}>Change the {t.bus.name} rate</Go>}
          </p>
        </Panel>
      ) : (
        <Panel title="Faster rate">
          <p className="secondary" style={{ fontSize: 13, lineHeight: 1.5 }}>
            {t.busMs > t.limitMs
              ? <>No faster rate brings this path within its limit: the bus transfer alone is {ms1(t.busMs)} against {ms(t.limitMs)}.</>
              : <>{t.message.name} is already at the fastest rate considered here.</>}
          </p>
        </Panel>
      )}

      <Panel title="How far to trust this">
        <p className="secondary" style={{ fontSize: 13, lineHeight: 1.5 }}>{HOW} The equations are under How it is computed.</p>
      </Panel>
    </>
  );
}

const num = (text: string) => (text.trim() === '' ? NaN : Number(text));
const factor = (n: number) => Number(n.toPrecision(3)).toString();

/** The sampling methods on offer, and a form to add one of the project's own. */
function Methods() {
  const { project, update } = useProject();
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ label: '', summary: '', dn: '0', dw: '0', order: '1', en: '0.5', ew: '1' });
  const [tried, setTried] = useState(false);
  const draft = { label: f.label, summary: f.summary.trim(), delay: { nominal: num(f.dn), worst: num(f.dw) }, error: { order: (f.order === '2' ? 2 : 1) as 1 | 2, nominal: num(f.en), worst: num(f.ew) } };
  const problem = methodProblem(project, draft);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem) return;
    update((p) => addSamplingMethod(p, draft));
    setF({ ...f, label: '', summary: '' });
    setTried(false);
    setAdding(false);
  };
  const box = (key: keyof typeof f, label: string, width = 110) => (
    <label className="field" style={{ flex: `0 1 ${width}px` }}>
      <span>{label}</span>
      <input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
    </label>
  );
  return (
    <Panel title="Sampling methods" actions={<button type="button" className="btn" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add method</button>}>
      {adding && (
        <form onSubmit={submit} noValidate style={{ marginBottom: 14, paddingBottom: 14, borderBottom: '1px solid var(--line)' }}>
          <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px' }}>
            {box('label', 'Name', 200)}
            {box('dn', 'Delay, nominal (samples)', 150)}
            {box('dw', 'Delay, worst (samples)', 150)}
            <label className="field">
              <span>Error grows with</span>
              <select value={f.order} onChange={(e) => setF({ ...f, order: e.target.value })}>
                <option value="1">Slope (n = 1)</option>
                <option value="2">Curvature (n = 2)</option>
              </select>
            </label>
            {box('en', 'Error factor, nominal', 150)}
            {box('ew', 'Error factor, worst', 150)}
            {box('summary', 'What it does', 260)}
            <button type="submit" className="btn primary">Add</button>
            <button type="button" className="btn" onClick={() => { setAdding(false); setTried(false); }}>Cancel</button>
          </div>
          {tried && problem && <p className="error" role="alert" style={{ marginTop: 8, fontSize: 13 }}>{problem}</p>}
        </form>
      )}
      <div className="scroll-x">
        <table className="t" style={{ minWidth: 760 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '24%' }}>Method</th><th scope="col">What it does</th>
              <th scope="col" style={{ width: '13%' }}>Delay, samples</th><th scope="col" style={{ width: '17%' }}>Error factor c, order n</th>
              <th scope="col" style={{ width: '9%' }}>Used by</th>
            </tr>
          </thead>
          <tbody>
            {samplingMethods(project).map((m) => {
              const users = project.devices.filter((d) => (d.sampling?.method ?? 'zoh') === m.id).map((d) => d.id);
              return (
                <tr key={m.id}>
                  <th scope="row">{m.label}{m.custom && <div className="muted">Added by this project</div>}</th>
                  <td>{m.summary || <span className="muted">—</span>}</td>
                  <td className="mono">{factor(m.delay.nominal)} / {factor(m.delay.worst)}</td>
                  <td className="mono">{factor(m.error.nominal)} / {factor(m.error.worst)}, n = {m.error.order}</td>
                  <td>
                    {users.length ? users.join(', ') : <span className="muted">None</span>}
                    {m.custom && <div><button type="button" className="btn danger" style={{ minHeight: 26, padding: '1px 8px', marginTop: 4 }} aria-label={`Remove ${m.label}`} onClick={() => update((p) => removeSamplingMethod(p, m.id))}>Remove</button></div>}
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
