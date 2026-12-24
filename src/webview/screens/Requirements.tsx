import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { RichText } from '../components/RichText';
import { useArrival } from '../components/useArrival';
import { calledNow, RequirementIds } from '../components/requirements/RequirementIds';
import { Page, PageHead, Panel, Stat } from '../components/ui';
import { REQUIREMENT_FORMULAS, patternOf, perOf, projectRequirements, repeatedIds, requirementsCsv, type RequirementFormula, type SignalRequirement } from '../lib/requirements';
import { Go } from '../lib/router';
import { saveFile } from '../lib/saveFile';
import { useProject } from '../model/store';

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
          <td><Formula text={f.template} /></td>
          <td>{perOf(f, project)}</td>
          <td>{f.source}</td>
          <td>{f.verification}</td>
        </tr>
      ))}
    </tbody>
  );
}

/** Every generated requirement, filtered by signal, level, completeness and text. */
export function Requirements({ param, target }: ScreenProps) {
  const asked = target?.requirement;
  const row = useArrival<HTMLTableRowElement>(target, asked !== undefined);
  const { project } = useProject();
  const fixed = project.requirementIds !== undefined;
  const all = useMemo(() => projectRequirements(project), [project]);
  // A link, or a search, can hold the ID from before the project changed to IDs that keep their meaning.
  const old = useMemo(() => (asked === undefined || all.some((r) => r.id === asked) ? undefined : calledNow(project, asked, param)), [project, all, asked, param]);
  const wanted = old?.now ?? asked;
  const repeated = useMemo(() => repeatedIds(all), [all]);
  const [signal, setSignal] = useState(param && project.signals.some((s) => s.id === param) ? param : 'all');
  const [lastParam, setLastParam] = useState(param);
  if (param !== lastParam) {
    setLastParam(param);
    setSignal(param && project.signals.some((s) => s.id === param) ? param : 'all');
  }
  const [level, setLevel] = useState<Level>('all');
  const [status, setStatus] = useState<Status>('all');
  const [search, setSearch] = useState('');

  // A link to one requirement clears what could hide it.
  const [followed, setFollowed] = useState(target);
  if (followed !== target) {
    setFollowed(target);
    if (asked !== undefined) { setLevel('all'); setStatus('all'); setSearch(''); setSignal(param && project.signals.some((s) => s.id === param) ? param : 'all'); }
  }

  const typed = search.trim().toUpperCase();
  const oldTyped = useMemo(() => (all.some((r) => r.id === typed) ? undefined : calledNow(project, typed)), [project, all, typed]);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all.filter((r) =>
    (signal === 'all' || r.signalId === signal) && (level === 'all' || r.level === level)
    && (status === 'all' || (status === 'incomplete') === r.tbd)
    && words.every((w) => `${r.id} ${r.text} ${r.allocatedTo} ${r.traces.join(' ')}`.toLowerCase().includes(w)));
  const written = new Set(all.map((r) => r.signalId));
  const signals = project.signals.filter((s) => written.has(s.id));
  const bySignal = new Map<string, SignalRequirement[]>(signals.map((s) => [s.id, []]));
  for (const r of shown) bySignal.get(r.signalId)!.push(r);
  const groups = signals.map((s) => ({ signal: s, rows: bySignal.get(s.id)! })).filter((g) => g.rows.length > 0);
  const count = (f: (r: SignalRequirement) => boolean) => all.filter(f).length;
  const chip = <T extends string>(value: T, current: T, set: (v: T) => void, label: string) => (
    <button key={value} type="button" className="chip" aria-pressed={current === value} onClick={() => set(value)}>{label}</button>
  );
  const file = signal === 'all' ? 'generated-requirements.csv' : `generated-requirements-${signal}.csv`;

  return (
    <Page>
      <PageHead title="Generated requirements" lede={LEDE}>
        <button type="button" className="btn primary" disabled={shown.length === 0} onClick={() => saveFile(file, requirementsCsv(project, shown))}>
          Export {shown.length === all.length ? 'all' : shown.length} as CSV
        </button>
      </PageHead>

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
        <Stat label="High-level" value={String(count((r) => r.level === 'HLR'))} />
        <Stat label="Low-level" value={String(count((r) => r.level === 'LLR'))} />
        <Stat label="Incomplete" value={String(count((r) => r.tbd))} tone={count((r) => r.tbd) ? 'warn' : 'ok'} />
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
            <FormulaRows title="High-level requirements (HLR): the logical layer" rows={REQUIREMENT_FORMULAS.filter((f) => f.level === 'HLR')} />
            <FormulaRows title="Low-level requirements (LLR): the physical layer and software" rows={REQUIREMENT_FORMULAS.filter((f) => f.level === 'LLR')} />
          </table>
        </div>
        <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>
          {fixed ? 'In an ID, nnnn is the number of the signal, mmmm of the message, pppp of the realization and Ff of its frame. An analog channel has Aa in place of Ff. BUS and LRU are the names they had first. Where a signal is in several messages, the text names the message as well.'
            : 'In an ID, nnnn is the signal number and BUS and LRU are their names. If two requirements would get the same ID, the earliest message keeps it and the others name theirs, as in LLR-0611-CAN-A.MSG-0143-010.'} An optional clause is left out when its value does not apply, and a value the database does not hold is written [TBD].
        </p>
      </Panel>

      <Panel title="Requirements" note={shown.length === all.length ? `${all.length} requirements` : `${shown.length} of ${all.length} requirements`}>
        <div className="row" style={{ alignItems: 'flex-end', gap: '12px 16px', marginBottom: 14 }}>
          <label className="field" style={{ flex: '1 1 220px' }}>
            <span>Search</span>
            <input type="search" value={search} placeholder="ID, text, LRU or traced requirement" onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label className="field">
            <span>Signal</span>
            <select value={signal} onChange={(e) => setSignal(e.target.value)}>
              <option value="all">All signals</option>
              {signals.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.id}</option>)}
            </select>
          </label>
          <div className="chips" role="group" aria-label="Level">
            {chip<Level>('all', level, setLevel, 'HLR and LLR')}
            {chip<Level>('HLR', level, setLevel, 'HLR, logical layer')}
            {chip<Level>('LLR', level, setLevel, 'LLR, physical layer and software')}
          </div>
          <div className="chips" role="group" aria-label="Status">
            {chip<Status>('all', status, setStatus, 'All')}
            {chip<Status>('incomplete', status, setStatus, 'Incomplete')}
            {chip<Status>('complete', status, setStatus, 'Complete')}
          </div>
        </div>
        <div role="status">{oldTyped && <p className="callout warn" style={{ marginBottom: 14 }}>{oldTyped.text}</p>}</div>
        <div className="scroll-x">
          <table className="t" style={{ minWidth: 980 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: '16%' }}>ID</th><th scope="col" style={{ width: '6%' }}>Level</th><th scope="col">Requirement</th>
                <th scope="col" style={{ width: '11%' }}>Allocated to</th><th scope="col" style={{ width: '17%' }}>Traces to</th>
                <th scope="col" style={{ width: '9%' }}>Verification</th>
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.signal.id}>
                <tr className="sig-group">
                  <th scope="colgroup" colSpan={6}>
                    <Go to="signals" param={g.signal.id}>{g.signal.name}</Go> <span className="mono muted">{g.signal.id}</span> · {g.rows.length}
                  </th>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.id} {...(r.id === wanted ? { ref: row, className: 'selected', tabIndex: -1 } : {})}>
                    <th scope="row"><span className="mono" style={{ whiteSpace: 'nowrap' }}>{r.id}</span></th>
                    <td>{r.level}</td>
                    <td>{old?.now === r.id && <div className="warn">{old.text}</div>}{r.text.includes('$') ? <RichText source={r.text} /> : r.text}{r.tbd && <div className="warn">Incomplete: contains [TBD]</div>}</td>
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
      </Panel>

      <Panel title="How they are written">
        <ul className="secondary" style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
          <li>One "shall" per requirement, with a named subject (an LRU, or the signal) and a measurable condition.</li>
          {fixed ? (
            <>
              <li>An identifier names all that the requirement is about, by permanent IDs: HLR-nnnn-050 the signal, HLR-nnnn-Mmmmm-010 the signal in one message, LLR-nnnn-BUS_Ppppp-Ff-010 in one frame on a bus, LLR-nnnn-LRU_Mmmmm-020 in the software of an LRU. It keeps its meaning or disappears, whatever is added, removed or renamed.</li>
              <li>When messages with different publishers carry a signal, HLRs 020 to 070 and 100 are for every one of them. Their text can gain a publisher while the ID stays, so compare both.</li>
            </>
          ) : (
            <>
              <li>Identifiers come from the signal, bus and LRU (HLR-0611-050, LLR-0611-CAN-A-010), so they stay the same every time the requirements are generated. Where two would be the same, the others also name their message, realization or LRU.</li>
              <li>When messages with different publishers carry a signal, HLRs 020 to 070 and 100 are for every one of them and keep their IDs. A stored or exported ID stands for the same statement, but its text can have gained a publisher, so compare both. HLR 010, 011 and so on are one for each message, numbered in the order of the message IDs.</li>
            </>
          )}
          <li>An HLR traces up to the system requirements linked to its message. An LLR traces to the HLRs it satisfies, and to the LRU's own software requirement where one is mapped.</li>
          <li>A value the database does not hold is written [TBD] and the requirement is counted as incomplete. Fill it by completing the signal's definition, layout, software mapping or sampling.</li>
          <li>Verification is the proposed method: test, analysis or inspection.</li>
          <li>These are drafts for review. They are not stored, approved or baselined by the tool.</li>
        </ul>
      </Panel>
    </Page>
  );
}
