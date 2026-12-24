import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { ChipGroup, Columns, KeyValue, Page, PageHead, Panel } from '../components/ui';
import { Go } from '../lib/router';
import { publishersOf } from '../lib/routing';
import { marginMs, signedMs, timingPaths, type TimingPath } from '../lib/timing';
import { pathKey, whatIfFaster } from '../lib/timingWhatIf';
import { useProject } from '../model/store';

type Mode = 'wait' | 'bus';
const MODES = [
  { value: 'wait' as const, label: 'Latency includes the wait to send' },
  { value: 'bus' as const, label: 'Bus transfer only' },
];

const LEDE = 'Worst-case age of each signal when it reaches the receiver, against its latency requirement. Computed from message rates and bus settings.';
const PROCESSING_NOTE = 'Processing times are not included until both devices supply them.';
const HOW = 'Wait to send is one full period. On the bus is this frame or word, plus every other one on that bus going first once.';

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

  // Initial selection: the signal named in the URL, else the first path over its limit, else the tightest margin.
  const [picked, setPicked] = useState<string | undefined>(() => {
    const fromParam = param ? paths.find((t) => t.signal.id === param) : undefined;
    const over = paths.find((t) => marginMs(t, true) < 0);
    const tightest = [...paths].sort((a, b) => marginMs(a, true) - marginMs(b, true))[0];
    const t = fromParam ?? over ?? tightest;
    return t && pathKey(t);
  });
  const selected = paths.find((t) => pathKey(t) === picked) ?? paths[0];

  const over = paths.filter((t) => marginMs(t, includeWait) < 0).length;
  const summary = over
    ? <span className="error">{over} of {paths.length} paths over their limit</span>
    : <span className="ok">All {paths.length} paths within their limit</span>;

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
                    <th scope="col" style={{ width: '27%' }}>Signal</th>
                    <th scope="col" style={{ width: '25%' }}>Path</th>
                    <th scope="col" style={{ width: '13%' }}>Wait to send</th>
                    <th scope="col" style={{ width: '12%' }}>On the bus</th>
                    <th scope="col" style={{ width: '10%' }}>Limit</th>
                    <th scope="col" style={{ width: '13%' }}>Margin</th>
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
                        <td className="mono">{ms1(t.busMs)}</td>
                        <td className="mono">{ms(t.limitMs)}</td>
                        <td className="mono"><Margin value={marginMs(t, includeWait)} /></td>
                      </tr>
                    );
                  })}
                  {paths.length === 0 && (
                    <tr><td colSpan={6} className="muted">No signal with a latency limit is carried on a bus.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        }
        aside={selected && <Aside path={selected} />}
      />
    </Page>
  );
}

function Aside({ path: t }: { path: TimingPath }) {
  const { project } = useProject();
  const publisher = publishersOf(project, t.message)[0];
  const receiver = t.receivers[0];
  const total = t.waitMs + t.busMs;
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
            [`${receiver ?? 'Receiver'} read and scale`, undefined],
            ['Known total', <Total value={total} limit={t.limitMs} />],
            ['Limit', <span className="mono">{ms(t.limitMs)}</span>],
          ]}
        />
        <p className="secondary" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>{PROCESSING_NOTE}</p>
      </Panel>

      {whatIf ? (
        <Panel title={`If ${what} ran at ${whatIf.rateHz} Hz`}>
          <KeyValue
            rows={[
              ['Known total', <Total value={whatIf.totalMs} limit={whatIf.path.limitMs} />],
              ['Left for processing', <span className={'mono' + (whatIf.leftMs < 0 ? ' error' : '')}>{whatIf.leftMs < 0 ? 'None, ' + ms1(-whatIf.leftMs) + ' over' : ms1(whatIf.leftMs)}</span>],
              [`${t.bus.name} load`, <span className="mono">{whatIf.loadBefore} to {whatIf.loadAfter}</span>],
            ]}
          />
          <p className="secondary" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>
            <Go to="messages" param={t.message.id}>Change the {t.bus.name} rate</Go>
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

      <Panel title="How it is computed">
        <p className="secondary" style={{ fontSize: 13, lineHeight: 1.5 }}>{HOW}</p>
      </Panel>
    </>
  );
}
