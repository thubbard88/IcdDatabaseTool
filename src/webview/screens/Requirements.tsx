import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ScreenProps } from '../App';
import { Paged } from '../components/Paged';
import { NamedViews } from '../components/NamedViews';
import { RichText } from '../components/RichText';
import { useArrival } from '../components/useArrival';
import { calledNow, RequirementIds } from '../components/requirements/RequirementIds';
import { BlockRequirementsPage } from '../components/blocks/requirements/BlockRequirementsPage';
import { ChipGroup, Page, PageHead, Panel, Stat } from '../components/ui';
import { pagesOf, pageWith } from '../lib/pages';
import { placeOf } from '../../core/bindings/paths';
import { formulasOf, patternOf, perOf, repeatedIds, requirementsCsv, templateOf, type RequirementFormula, type SignalRequirement } from '../../core/requirements';
import { cameBack, Go, keepView, select, viewOf } from '../lib/router';
import { requirementsOf } from '../../core/shared';
import { saveFile } from '../lib/saveFile';
import { useProject } from '../model/store';
import { UntilChecked } from '../components/UntilChecked';

const LEDE =
  'Requirements written from the database for every signal in use. High-level requirements (HLR) state what the logical layer must provide; low-level requirements (LLR) state how each bus and each LRU implements it, and trace to the HLRs they satisfy. They are generated each time, so they follow every edit.';

type Level = 'all' | 'HLR' | 'LLR';
type Status = 'all' | 'incomplete' | 'complete';

/** A formula with its <placeholders> set apart from the fixed words. */
function Formula({ text }: { text: string }) {
  return (
    <>
      {text.split(' | ').map((alternative, i) => (
        <div key={i} style={i ? { marginTop: 6 } : undefined}>
          {i > 0 && <span className="muted">or </span>}
          {alternative.split(/(<[^>]+>)/).map((part, k) => (part.startsWith('<') ? <span key={k} className="mono" style={{ color: 'var(--accent)' }}>{part}</span> : part))}
        </div>
      ))}
    </>
  );
}

function FormulaRows({ title, rows }: { title: string; rows: RequirementFormula[] }) {
  const { project } = useProject();
  return (
    <tbody>
      <tr className="sig-group"><th scope="colgroup" colSpan={6}>{title}</th></tr>
      {rows.map((f) => (
        <tr key={f.id}>
          <th scope="row"><span className="mono" style={{ whiteSpace: 'nowrap' }}>{patternOf(f, project)}</span></th>
          <td>{f.kind}</td>
          <td><Formula text={templateOf(f, project)} /></td>
          <td>{perOf(f, project)}</td>
          <td>{f.source}</td>
          <td>{f.verification}</td>
        </tr>
      ))}
    </tbody>
  );
}

/** Beside the text of a requirement, and in no export: nobody has said which path its variable is for. */
function NotAssigned({ of: r }: { of: SignalRequirement }) {
  const { project } = useProject();
  if (!r.names || ['path', 'gone'].includes(placeOf(project, r.names).at)) return null;
  return <div className="warn">{r.names.variable} is not assigned to a path. <Go to="software" param={`${r.names.device}~${r.signalId}`}>Signal bindings</Go></div>;
}

/** What is looked at. Going back to the screen brings it back; a link starts afresh. */
interface View {
  signal: string;
  level: Level;
  status: Status;
  search: string;
  /** Absent until a page is turned or the filters change: the page of the requirement that a link asks for. */
  page?: number;
}
const VIEW = 'requirements';
const STANDARD = { signal: 'all', level: 'all' as Level, status: 'all' as Status, search: '' };

/** Everything that a row shows, and the heading above it. */
const wordsIn = (r: SignalRequirement, signal: string) =>
  `${r.id} ${r.level} ${signal} ${r.signalId} ${r.text} ${r.allocatedTo} ${r.traces.join(', ')} ${r.verification}${r.tbd ? ' Incomplete: contains [TBD]' : ''}`.toLowerCase();

type Of = 'signals' | 'blocks';
/** Set when the person chose the other table, so that the keyboard stays on the choice, which is drawn anew. */
let switched = false;

function Tabs({ of }: { of: Of }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (switched) box.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    switched = false;
  }, []);
  return (
    <div ref={box}>
      <ChipGroup<Of>
        label="Requirements of" value={of} options={[{ value: 'signals', label: 'Of signals (generated)' }, { value: 'blocks', label: 'Of software blocks' }]}
        onChange={(x) => { if (x === of) return; switched = true; select(x === 'blocks' ? { tab: x } : undefined); }}
      />
    </div>
  );
}

/** The requirements of signals, and in a project with blocks also those of blocks. A project without sees the first only. */
export function Requirements(props: ScreenProps) {
  const { project } = useProject();
  if (!project.blocks?.length && !project.blockSettings?.requirementFiles?.length) return <SignalRequirements {...props} />;
  if (props.target?.tab === 'blocks') return <BlockRequirementsPage target={props.target} tabs={<Tabs of="blocks" />} />;
  return <SignalRequirements {...props} tabs={<Tabs of="signals" />} />;
}

/** Every generated requirement, filtered by signal, level, completeness and text. */
function SignalRequirements({ param, target, tabs }: ScreenProps & { tabs?: ReactNode }) {
  const asked = target?.requirement;
  const { project } = useProject();
  const fixed = project.requirementIds !== undefined;
  const all = requirementsOf(project);
  const formulas = formulasOf(project);
  // A link, or a search, can hold the ID from before the project changed to IDs that keep their meaning.
  const old = useMemo(() => (asked === undefined || all.some((r) => r.id === asked) ? undefined : calledNow(project, asked, param)), [project, all, asked, param]);
  const wanted = old?.now ?? asked;
  const repeated = useMemo(() => repeatedIds(all), [all]);
  const totals = useMemo(() => {
    const count = (f: (r: SignalRequirement) => boolean) => all.reduce((n, r) => n + (f(r) ? 1 : 0), 0);
    return { high: count((r) => r.level === 'HLR'), low: count((r) => r.level === 'LLR'), open: count((r) => r.tbd) };
  }, [all]);
  const signals = useMemo(() => {
    const written = new Set(all.map((r) => r.signalId));
    return project.signals.filter((s) => written.has(s.id));
  }, [all, project]);

  /** A link to one requirement clears what could hide it. Any other keeps the filters and sets the signal. */
  const arrive = (was?: View): View => {
    const kept = cameBack() ? viewOf<View>(VIEW) : undefined;
    if (kept) return kept;
    const { level, status, search } = was && wanted === undefined ? was : { level: 'all' as const, status: 'all' as const, search: '' };
    return { level, status, search, signal: param && project.signals.some((s) => s.id === param) ? param : 'all' };
  };
  const [view, setView] = useState<View>(() => arrive());
  const [followed, setFollowed] = useState({ param, target });
  if (followed.param !== param || followed.target !== target) {
    setFollowed({ param, target });
    setView(arrive(view));
  }
  useEffect(() => keepView(VIEW, view), [view]);
  const { signal, level, status } = view;
  const narrow = (change: Partial<View>) => setView({ ...view, ...change, page: 0 });

  // Typing stays quick with a long list: the box follows the keys and the list catches up.
  const search = useDeferredValue(view.search);
  /** Made at the first search, as it is as long as all requirements together. */
  const texts = useMemo(() => {
    let made: string[] | undefined;
    const names = new Map(signals.map((s) => [s.id, s.name]));
    return () => (made ??= all.map((r) => wordsIn(r, names.get(r.signalId) ?? '')));
  }, [all, signals]);
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const text = words.length ? texts() : [];
    return all.filter((r, i) =>
      (signal === 'all' || r.signalId === signal) && (level === 'all' || r.level === level)
      && (status === 'all' || (status === 'incomplete') === r.tbd)
      && words.every((w) => text[i].includes(w)));
  }, [all, texts, search, signal, level, status]);
  const { groups, pages, starts } = useMemo(() => {
    const bySignal = new Map<string, SignalRequirement[]>(signals.map((s) => [s.id, []]));
    for (const r of shown) bySignal.get(r.signalId)!.push(r);
    const groups = signals.map((s) => ({ signal: s, rows: bySignal.get(s.id)! })).filter((g) => g.rows.length > 0);
    // Where each group begins in the whole table, below its column headings.
    const starts = [2];
    groups.forEach((g, i) => starts.push(starts[i] + g.rows.length + 1));
    return { groups, pages: pagesOf(groups.map((g) => g.rows.length)), starts };
  }, [signals, shown]);
  const page = Math.min(pages.length - 1, view.page ?? (() => {
    if (wanted === undefined) return 0;
    const group = groups.findIndex((g) => g.rows.some((r) => r.id === wanted));
    return group < 0 ? 0 : pageWith(pages, group, groups[group].rows.findIndex((r) => r.id === wanted));
  })());
  const row = useArrival<HTMLTableRowElement>(target, wanted !== undefined);
  const options = useMemo(() => signals.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.id}</option>), [signals]);
  const typed = search.trim().toUpperCase();
  const oldTyped = useMemo(() => (all.some((r) => r.id === typed) ? undefined : calledNow(project, typed)), [project, all, typed]);
  const chip = <T extends string>(value: T, current: T, set: (v: T) => void, label: string) => (
    <button key={value} type="button" className="chip" aria-pressed={current === value} onClick={() => set(value)}>{label}</button>
  );
  const file = signal === 'all' ? 'generated-requirements.csv' : `generated-requirements-${signal}.csv`;

  return (
    <Page>
      <PageHead title="Generated requirements" lede={LEDE}>
        <UntilChecked><button type="button" className="btn primary" disabled={shown.length === 0} onClick={() => saveFile(file, requirementsCsv(project, shown))}>
          Export {shown.length === all.length ? 'all' : shown.length} as CSV
        </button></UntilChecked>
      </PageHead>
      {tabs}

      {repeated.length > 0 && (
        <p className="callout error" role="alert">
          {repeated.length === 1 ? '1 ID is' : `${repeated.length} IDs are`} used by more than one requirement, for example {repeated[0]}. Give the signals or other records that share a number different IDs before you export.
        </p>
      )}

      <RequirementIds />

      {old && !old.now && <p className="callout warn" role="status">{old.text}</p>}
      {asked !== undefined && !old && !all.some((r) => r.id === asked) && <p className="callout warn" role="status">{asked} is not among the generated requirements any more.</p>}

      <div className="row" style={{ gap: 28 }}>
        <Stat label="Requirements" value={String(all.length)} />
        <Stat label="High-level" value={String(totals.high)} />
        <Stat label="Low-level" value={String(totals.low)} />
        <Stat label="Incomplete" value={String(totals.open)} tone={totals.open ? 'warn' : 'ok'} />
      </div>

      <Panel title="How each requirement is generated" note="Values in <angle brackets> are read from the database">
        <div className="scroll-x">
          <table className="t" style={{ minWidth: 980 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: '15%' }}>ID</th><th scope="col" style={{ width: '11%' }}>Type</th><th scope="col">Formula</th>
                <th scope="col" style={{ width: '13%' }}>One for each</th><th scope="col" style={{ width: '19%' }}>Values come from</th>
                <th scope="col" style={{ width: '9%' }}>Verification</th>
              </tr>
            </thead>
            <FormulaRows title="High-level requirements (HLR): the logical layer" rows={formulas.filter((f) => f.level === 'HLR')} />
            <FormulaRows title="Low-level requirements (LLR): the physical layer and software" rows={formulas.filter((f) => f.level === 'LLR')} />
          </table>
        </div>
        <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>
          {fixed ? 'In an ID, nnnn is the number of the signal, mmmm of the message, pppp of the message on its bus and Ff of the frame there. An analog channel has Aa in place of Ff. BUS and LRU are the names they had first. Where a signal is in several messages, the text names the message as well.'
            : 'In an ID, nnnn is the signal number and BUS and LRU are their names. If two requirements would get the same ID, the earliest message keeps it and the others name theirs, as in LLR-0611-CAN-A.MSG-0143-010.'} {formulas.some((f) => f.id.endsWith('_LRU-210')) && 'Where the paths of a signal have software variables of their own, pppp-Ff is the message on its bus and the frame there, and Pp the port of the receiver. '}An optional clause is left out when its value does not apply, and a value the database does not hold is written [TBD].
        </p>
      </Panel>

      <Panel title="Requirements" note={shown.length === all.length ? `${all.length} requirements` : `${shown.length} of ${all.length} requirements`}>
        <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px', marginBottom: 14 }}>
          <label className="field" style={{ flex: '1 1 220px' }}>
            <span>Search</span>
            <input type="search" value={view.search} placeholder="ID, signal, text, LRU or traced requirement" onChange={(e) => narrow({ search: e.target.value })} />
          </label>
          <label className="field">
            <span>Signal</span>
            <select value={signal} onChange={(e) => narrow({ signal: e.target.value })}>
              <option value="all">All signals</option>
              {options}
            </select>
          </label>
          <div className="chips" role="group" aria-label="Level">
            {chip<Level>('all', level, (x) => narrow({ level: x }), 'HLR and LLR')}
            {chip<Level>('HLR', level, (x) => narrow({ level: x }), 'HLR, logical layer')}
            {chip<Level>('LLR', level, (x) => narrow({ level: x }), 'LLR, physical layer and software')}
          </div>
          <div className="chips" role="group" aria-label="Status">
            {chip<Status>('all', status, (x) => narrow({ status: x }), 'All')}
            {chip<Status>('incomplete', status, (x) => narrow({ status: x }), 'Incomplete')}
            {chip<Status>('complete', status, (x) => narrow({ status: x }), 'Complete')}
          </div>
          <NamedViews table="requirements" now={{ signal, level, status, search: view.search }} standard={STANDARD} apply={(x) => setView({ ...x, signal: signals.some((s) => s.id === x.signal) ? x.signal : 'all' })} />
        </div>
        <div role="status">{oldTyped && <p className="callout warn" style={{ marginBottom: 14 }}>{oldTyped.text}</p>}</div>
        <Paged searched what="requirements" pages={pages} page={page} onPage={(x) => setView({ ...view, page: x })}>
        <div className="scroll-x">
          <table className="t" style={{ minWidth: 980 }} aria-rowcount={starts[groups.length] - 1}>
            <thead>
              <tr aria-rowindex={1}>
                <th scope="col" style={{ width: '16%' }}>ID</th><th scope="col" style={{ width: '6%' }}>Level</th><th scope="col">Requirement</th>
                <th scope="col" style={{ width: '11%' }}>Allocated to</th><th scope="col" style={{ width: '17%' }}>Traces to</th>
                <th scope="col" style={{ width: '9%' }}>Verification</th>
              </tr>
            </thead>
            {pages[page].map(({ group, from, to }) => ({ ...groups[group], at: starts[group], from, to })).filter((g) => g.rows).map((g) => (
              <tbody key={g.signal.id}>
                <tr className="sig-group" aria-rowindex={g.at}>
                  <th scope="colgroup" colSpan={6}>
                    <Go to="signals" param={g.signal.id}>{g.signal.name}</Go> <span className="mono muted">{g.signal.id}</span> · {g.rows.length}{g.from > 0 && ', continued'}
                  </th>
                </tr>
                {g.rows.slice(g.from, g.to).map((r, i) => (
                  <tr key={r.id} aria-rowindex={g.at + 1 + g.from + i} {...(r.id === wanted ? { ref: row, className: 'selected', tabIndex: -1 } : {})}>
                    <th scope="row"><span className="mono" style={{ whiteSpace: 'nowrap' }}>{r.id}</span></th>
                    <td>{r.level}</td>
                    <td>{old?.now === r.id && <div className="warn">{old.text}</div>}{r.text.includes('$') ? <RichText source={r.text} /> : r.text}{r.tbd && <div className="warn">Incomplete: contains [TBD]</div>}<NotAssigned of={r} /></td>
                    <td>{r.allocatedTo}</td>
                    <td><span className="mono">{r.traces.length ? r.traces.join(', ') : '—'}</span></td>
                    <td>{r.verification}</td>
                  </tr>
                ))}
              </tbody>
            ))}
            {groups.length === 0 && <tbody><tr><td colSpan={6} className="muted">{all.length ? 'No requirement matches.' : 'No requirements yet.'}</td></tr></tbody>}
          </table>
        </div>
        </Paged>
      </Panel>

      <Panel title="How they are written">
        <ul className="secondary" style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
          <li>One "shall" per requirement, with a named subject (an LRU, or the signal) and a measurable condition.</li>
          {fixed ? (
            <>
              <li>An identifier names all that the requirement is about, by permanent IDs: HLR-nnnn-050 the signal, HLR-nnnn-Mmmmm-010 the signal in one message, LLR-nnnn-BUS_Ppppp-Ff-010 in one frame on a bus, LLR-nnnn-LRU_Mmmmm-020 in the software of an LRU. It keeps its meaning or disappears, whatever is added, removed or renamed.</li>
              <li>When messages with different senders carry a signal, HLRs 020 to 070 and 100 are for every one of them. Their text can gain a sender while the ID stays, so compare both.</li>
            </>
          ) : (
            <>
              <li>Identifiers come from the signal, bus and LRU (HLR-0611-050, LLR-0611-CAN-A-010), so they stay the same every time the requirements are generated. Where two would be the same, the others also name their message, frame or LRU.</li>
              <li>When messages with different senders carry a signal, HLRs 020 to 070 and 100 are for every one of them and keep their IDs. A stored or exported ID stands for the same statement, but its text can have gained a sender, so compare both. HLR 010, 011 and so on are one for each message, numbered in the order of the message IDs.</li>
            </>
          )}
          <li>An HLR traces up to the system requirements linked to its message. An LLR traces to the HLRs it satisfies, and to the LRU's own software requirement where one is mapped.</li>
          <li>A value the database does not hold is written [TBD] and the requirement is counted as incomplete. Fill it by completing the signal's definition, layout, software mapping or sampling.</li>
          <li>Verification is the proposed method: test, analysis or inspection.</li>
          <li>These are proposed texts. The tool does not store, approve or baseline them.</li>
        </ul>
      </Panel>
    </Page>
  );
}
