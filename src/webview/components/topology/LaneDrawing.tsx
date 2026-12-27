import { useMemo, type CSSProperties } from 'react';
import { NO_SCOPE } from '../../../core/overview';
import { useProject } from '../../model/store';
import { Go } from '../../lib/router';
import { messagesAt } from '../../../core/lookup';
import { busScreen, devicesOn, list, plural, realizationsOn, roleOf } from '../../../core/routing';
import { shade } from '../../lib/shade';
import { calledWithSource } from '../../../core/sources';
import { SLANT, type Joint, type LaneGeometry, type Lit, type Pair } from '../../lib/lanes';

/** Arrow beside the dot, on the side of the LRU: to the line it sends on, or away from it to the LRU. */
function arrows({ x, y, side, sends, receives }: Joint): string {
  const out = side === 'left' ? -1 : 1;
  const [near, far, mid] = [x + out * 5, x + out * 14, x + out * 9.5];
  const head = (tip: number, end: number) => `M${tip} ${y}L${end} ${y - 4.5}V${y + 4.5}Z`;
  if (sends && receives) return head(near, mid) + head(far, mid);
  return sends ? head(near, far) : receives ? head(far, near) : '';
}
const dot = ({ x, y }: Joint, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

/** The compact drawing: boxes at both sides, one upright line for each bus between them. */
export function LaneDrawing({ g, lit, chosen, ringed, pick, onBus, picked, onPair, near }: {
  g: LaneGeometry;
  lit?: Lit;
  chosen?: string;
  ringed: (bus: string) => boolean;
  /** What makes a box or a name one that can be chosen. */
  pick: (name: string) => object;
  onBus: (bus: string) => void;
  picked?: Pair;
  onPair: (pair: Pair) => void;
  /** The LRU whose neighbours are drawn. */
  near?: string;
}) {
  const { project } = useProject();
  const color = new Map(g.lanes.map((l) => [l.bus, shade(l.color)]));
  /** For the mouse, what the boxes of the drawing with its own places say. */
  const told = useMemo(() => new Map([
    ...g.rows.map((r) => {
      const n = (role: 'P' | 'S') => messagesAt(project, r.id).filter((m) => roleOf(project, m.id, r.id) === role).length;
      const redundancy = project.devices.find((d) => d.id === r.id)?.redundancy;
      return [r.id, `${r.id}, ${r.title}${redundancy ? `, ${redundancy.group} channel ${redundancy.channel}` : ''}. Publishes ${n('P')}, receiver of ${n('S')}`] as const;
    }),
    ...g.lanes.map((l) => [`bus ${l.bus}`, `${l.bus}, ${l.kind}, ${plural(devicesOn(project, l.bus).length, 'LRU')}, ${plural(new Set(realizationsOn(project, l.bus).map((r) => r.messageId)).size, 'message')}`] as const),
  ]), [g, project]);
  const strong = (device: string, bus: string) => !lit || lit.joined(device, bus);
  const tone = (on: boolean) => (!lit ? '' : on ? ' lit' : ' faint');
  const lane = (on: boolean) => g.lanes.filter((l) => (!lit || lit.buses.has(l.bus)) === on).map((l) => {
    const d = `M${l.x} ${l.top}V${l.bottom}`;
    return <g key={l.bus} className={`topo-lane${tone(on)}`}><path className="halo" d={d} /><path d={d} stroke={color.get(l.bus)} strokeDasharray={l.draft ? '6 4' : undefined} /></g>;
  });
  /** As far as the last bus on which it is met. */
  const reach = g.wires.flatMap((w) => {
    const at = lit ? g.joints.filter((j) => j.device === w.device && lit.joined(j.device, j.bus)).map((j) => j.x) : [];
    return at.length ? [{ ...w, to: w.to > w.from ? Math.max(...at) : Math.min(...at) }] : [];
  });
  const joint = (j: Joint) => <path key={`${j.device} ${j.bus}`} data-bus={j.bus} data-device={j.device} className={`topo-joint${tone(strong(j.device, j.bus))}`} d={dot(j, 4) + arrows(j)} fill={color.get(j.bus)} />;
  const name = (x: number): CSSProperties => (g.slant
    ? { left: x - 2, top: g.top - 24 - over, transform: `rotate(-${SLANT}deg)`, transformOrigin: '0 100%' }
    : { left: x, top: g.top - 42, transform: 'translateX(-50%)' });
  /** Above the line over the kinds, where they are said once. */
  const over = g.kinds.length ? 30 : 0;

  return (
    <>
      <svg aria-hidden="true" width={g.w} height={g.h} style={{ position: 'absolute', inset: 0, fill: 'none' }}>
        {/* The rows of the two sides run between each other. A stripe leads from each box at the right, so that a mark is not read against one at the left. */}
        {g.wires.filter((w) => w.from > w.to).map((w) => <rect key={w.device} className="topo-band" data-device={w.device} x={w.to - 10} y={w.y - 7} width={w.from - w.to + 10} height="14" />)}
        {g.wires.map((w) => <path key={w.device} className={`topo-wire${lit ? ' faint' : ''}`} d={`M${w.from} ${w.y}H${w.to}`} />)}
        {g.kinds.map((k) => <path key={k.kind} className="topo-run" d={`M${k.from} ${k.y + 4}V${k.y}H${k.to}V${k.y + 4}`} stroke={shade(k.color)} />)}
        {lit && lane(false)}
        {reach.map((w) => <path key={w.device} className={`topo-wire lit${w.device === chosen ? ' own' : ''}`} d={`M${w.from} ${w.y}H${w.to}`} />)}
        {lane(true)}
        {lit && g.joints.filter((j) => !strong(j.device, j.bus)).map(joint)}
        {g.joints.filter((j) => strong(j.device, j.bus)).map(joint)}
        {g.pairs.map((l) => {
          const [a, b] = l.ends;
          const box = (j: Joint) => { const r = g.rows.find((x) => x.id === j.device)!; return j.side === 'left' ? r.x + r.w : r.x; };
          const same = picked?.from === l.from && picked.to === l.to;
          return <g key={`${l.from}/${l.to}`} data-flow={`${l.from} to ${l.to}`} className={`topo-open${same ? ' picked' : ''}`}><path d={`M${l.x} ${l.top}V${Math.min(a.y, b.y)}M${box(a)} ${a.y}H${l.x}V${b.y}H${box(b)}`} /><path className="end" d={arrows(a) + arrows(b)} /></g>;
        })}
        {/* A line can be chosen where it is, and says its name to the mouse. */}
        {g.lanes.map((l) => <path key={l.bus} className="topo-hit" d={`M${l.x} ${l.top}V${l.bottom}`} onClick={() => onBus(l.bus)}><title>{told.get(`bus ${l.bus}`)}</title></path>)}
      </svg>

      {g.lanes.map((l) => (
        <div key={l.bus} {...pick(l.bus)} aria-label={l.bus} role="group" className={`topo-pick topo-name${g.slant ? '' : ' flat'}${tone(!lit || lit.buses.has(l.bus))}${ringed(l.bus) ? ' ringed' : ''}`} style={name(l.x)}>
          <Go to={busScreen(project, l.bus)} param={l.bus} aria-current={chosen === l.bus ? 'true' : undefined} style={{ color: color.get(l.bus) }}>{l.bus}</Go>
          {!g.kinds.length ? <span>{l.kind}</span> : l.draft && <span>provisional</span>}
        </div>
      ))}
      {g.kinds.map((k) => <div key={k.kind} className="topo-kind" style={{ left: k.at, top: k.y - 16 - k.level * 13 }}>{k.kind}</div>)}
      {g.pairs.map((l) => (
        <button
          key={`${l.from}/${l.to}`} type="button" className="topo-flow" aria-pressed={picked?.from === l.from && picked.to === l.to} style={{ ...name(l.x), height: 22, padding: '0 8px' }}
          aria-label={`${l.from} to ${l.to}: ${list(l.flows.map((f) => calledWithSource(project, f.message)))} not delivered`} title={list(l.flows.map((f) => calledWithSource(project, f.message)))}
          onClick={() => onPair(l)}
        >
          {l.flows.length} not delivered
        </button>
      ))}

      {g.frames.map((f) => <div key={`${f.group} ${f.y} ${f.x}`} aria-hidden="true" className="topo-group" style={{ left: f.x, top: f.y, width: f.w, height: f.h }} />)}
      {g.heads.map((x) => (
        <div key={x.key} className={`topo-head${x.main ? ' main' : ''}`} style={{ left: x.x, top: x.y, width: x.w }}>
          {/* A name too long for one line takes two. */}
          <div title={x.name}>{x.subsystem !== undefined && (!x.main || near !== undefined) ? <Go to="topology" target={{ subsystem: x.subsystem || NO_SCOPE }} title={`Show ${x.name} and its neighbours`}>{x.name}</Go> : x.name}</div>
        </div>
      ))}
      {g.rows.map((r) => (
        <div
          key={r.id} {...pick(r.id)} aria-label={r.id} role="group" title={told.get(r.id)}
          className={`topo-pick topo-row${r.h > 30 ? ' tall' : ''}${r.main ? ' main' : ''}${tone(!lit || lit.devices.has(r.id))}${chosen === r.id ? ' ringed' : ''}`}
          style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
        >
          <Go to="devices" param={r.id} aria-current={chosen === r.id ? 'true' : undefined}>{r.id}</Go>{r.titled && <span>{r.title}</span>}
        </div>
      ))}
    </>
  );
}

/** What the signs of the drawing mean. */
export function LaneKey({ redundant }: { redundant: boolean }) {
  const sign = (sends: boolean, receives: boolean) => (
    <svg aria-hidden="true" width="34" height="12"><path d="M0 6H28" stroke="var(--edge)" strokeWidth="1.5" /><path d="M28 0V12" stroke="var(--text-2)" strokeWidth="2" /><path d={dot({ x: 28, y: 6 } as Joint, 4) + arrows({ x: 28, y: 6, side: 'left', sends, receives } as Joint)} fill="var(--text-2)" /></svg>
  );
  return (
    <>
      <span>{sign(true, false)}Sends on the bus</span>
      <span>{sign(false, true)}Receives from it</span>
      <span>{sign(true, true)}Both</span>
      <span>{sign(false, false)}Only wired to it</span>
      {redundant && <span><span aria-hidden="true" className="topo-group" style={{ position: 'static', width: 28, height: 14, borderRadius: 4 }} />Redundant LRUs</span>}
      <span>Lines that cross without a dot are not joined.</span>
    </>
  );
}
