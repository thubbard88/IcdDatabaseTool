import { useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react';
import type { ScreenProps } from '../App';
import { Hint } from '../components/Hint';
import { ChipGroup, Page, PageHead, Panel, PickOne } from '../components/ui';
import { FrameAddress } from '../components/FrameAddress';
import { SimulationExport } from '../components/SimulationExport';
import { SimulinkExport } from '../components/SimulinkExport';
import { BlocksCode } from '../components/blocks/source/BlocksCode';
import { useArrival } from '../components/useArrival';
import { WireCodecs } from '../components/WireCodecs';
import { HINTS } from '../lib/hints';
import { carriesChannels } from '../../core/protocols';
import { Go, showRecord } from '../lib/router';
import { busByName, messageById } from '../../core/routing';
import { isShared, publishedBy } from '../../core/sources';
import { useProject } from '../model/store';
import { codegenBuses, generateHeader, headerBanner, headerFileName, type StructMode } from '../../core/codegen';
import { payloadBuses, sharedPayloads } from '../../core/codePayloads';
import { BUILTIN_TEMPLATES, defaultTemplate, isBuiltin, PAYLOAD_TEMPLATES, type CodeLanguage, type CodeTemplate } from '../../core/codeTemplates';
import { renderTemplate, tryRender } from '../../core/jinja';
import { UntilChecked } from '../components/UntilChecked';
import { Editing } from '../components/readOnly/Editing';

const MAX_UPLOAD = 256 * 1024;

const codeBox: CSSProperties = {
  width: '100%', height: 500, margin: 0, background: 'var(--ground)', color: 'var(--text)',
  border: '1px solid var(--line-strong)', borderRadius: 4, padding: 12, fontFamily: 'var(--mono)', fontSize: 12,
  lineHeight: 1.55, whiteSpace: 'pre', overflow: 'auto', tabSize: 4, display: 'block',
};

const controlLabel: CSSProperties = { fontSize: 13, color: 'var(--muted)' };

const USES: [name: string, holds: ReactNode][] = [
  ['icd', <><span className="mono">source</span>, the revision the header comes from</>],
  ['bus', <><span className="mono">name</span>, <span className="mono">ident</span> for use in code, and <span className="mono">namespace</span>, which is <span className="mono">ident</span> in lower case. A header is not ready when C++ cannot use the namespace, or when either starts with a digit, whatever its template makes of them. Letters a template adds or changes itself are not checked</>],
  ['language', <><span className="mono">c</span> or <span className="mono">cpp</span></>],
  ['includes', <>A list of the shared payload headers that the structs come from. Empty unless they are chosen above</>],
  ['enums', <>A list. Each has <span className="mono">name, values, payload</span>, each value with <span className="mono">name</span> and <span className="mono">value</span>. <span className="mono">payload</span> is the shared enumeration, or empty</>],
  ['messages', <>A list. Each has <span className="mono">name, icd_id, id, rate_hz, bytes, fields, payload</span>. <span className="mono">payload</span> is the shared struct with these fields, or empty. <span className="mono">shares</span> has a sentence for each other word that only the SDI tells from this one</>],
  ['fields', <>A list in each message. Each has <span className="mono">name, type, unit, start_bit, bit_length, scale, offset, note</span></>],
  ['analog', <>A list of messages on an analog link. Each has <span className="mono">name, icd_id, fields, ends</span></>],
  ['ends', <>A list in each analog message, one for each converter. Each has <span className="mono">name, icd_id, device, kind, is_input, raw, bits, code_min, code_max, scale, offset, unit, invalid_below, invalid_above, in_range, limit_min, limit_max</span></>],
  ['loop', <>Inside a <span className="mono">for</span>: <span className="mono">index, index0, first, last, length</span></>],
  ['Filters', <span className="mono">upper, lower, snake, length</span>],
];

export function Code({ param, target }: ScreenProps) {
  const files = useArrival<HTMLDivElement>(target, target?.show === 'files');
  const simulation = useArrival<HTMLDivElement>(target, target?.show === 'simulation');
  const { project } = useProject();
  const buses = codegenBuses(project);
  const [busPick, setBus] = useState<string>(() => (param && buses.some((b) => b.name === param) ? param : buses[0]?.name ?? ''));
  const bus = buses.some((b) => b.name === busPick) ? busPick : buses[0]?.name ?? '';
  /** What the address named, until another one is chosen. */
  const [lost, setLost] = useState(() => (param && !buses.some((b) => b.name === param) ? param : undefined));
  const [lang, setLang] = useState<CodeLanguage>('c');
  const [mode, setMode] = useState<StructMode>('values');
  const [custom, setCustom] = useState<CodeTemplate[]>([]);
  const [pick, setPick] = useState<Record<CodeLanguage, string>>({ c: 'c', cpp: 'cpp' });
  const [msg, setMsg] = useState<{ text: string; bad: boolean }>({ text: '', bad: false });
  const nextId = useRef(1);

  const all = [...BUILTIN_TEMPLATES, ...custom].filter((t) => t.lang === lang);
  const cur = all.find((t) => t.id === pick[lang]) ?? all[0];
  const locked = isBuiltin(cur.id);

  const [examples, setExamples] = useState(false);
  const canShare = useMemo(() => payloadBuses(project).has(bus), [project, bus]);
  const [wanted, setShared] = useState(false);
  const shared = wanted && canShare;
  const header = useMemo(() => generateHeader(project, bus, lang, mode, { examples, shared }), [project, bus, lang, mode, examples, shared]);
  /** The files that the header includes, straight or through another. */
  const parts = useMemo(() => {
    if (!shared) return [];
    const all = sharedPayloads(project, lang, mode);
    const mine = all.headers.filter((h) => header.context.includes.includes(h.file));
    return all.types && mine.some((h) => h.context.includes.length) ? [...mine, all.types] : mine;
  }, [project, lang, mode, shared, header]);
  const [filePick, setFile] = useState('');
  const part = parts.find((h) => h.file === filePick);
  const { output, error } = useMemo(() => {
    if (part) return { output: headerBanner(part) + renderTemplate(PAYLOAD_TEMPLATES[lang], { ...part.context }), error: '' };
    const r = tryRender(cur.text, { ...header.context });
    // The banner is added here, so a custom template cannot leave it out.
    return r.error ? r : { ...r, output: headerBanner(header) + r.output };
  }, [cur.text, header, part, lang]);
  /** The titles go into files too, and name the source of a shared definition only. */
  const fromWhom = (id: string) => { const m = messageById(project, id); const from = m && !isShared(project, id) && publishedBy(project, m); return from ? ` from ${from}` : ''; };
  const at = busByName(project, bus);
  const analog = !!at && carriesChannels(at);
  const ready = (part ?? header).ready;
  const nothing = !part && header.context.messages.length === 0 && header.context.analog.length === 0;
  const hasExamples = header.definitions.some((d) => d.example);

  const say = (text: string, bad = false) => setMsg({ text, bad });

  const addTemplate = (name: string, text: string, note: string) => {
    const id = 'custom-' + nextId.current++;
    setCustom((c) => [...c, { id, lang, name, text }]);
    setPick((p) => ({ ...p, [lang]: id }));
    say(note);
  };

  const copyDefault = () => {
    const d = defaultTemplate(lang);
    addTemplate('custom_' + (custom.length + 1) + d.name.replace(/^default_\w+?(?=\.)/, ''), d.text, 'Started from the default. Edit it below.');
  };

  const upload = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > MAX_UPLOAD) {
      say('That file is over 256 KB.', true);
      input.value = '';
      return;
    }
    const r = new FileReader();
    r.onload = () => {
      addTemplate(file.name, String(r.result), 'Loaded ' + file.name + '.');
      input.value = '';
    };
    r.onerror = () => say('Could not read that file.', true);
    r.readAsText(file);
  };

  const edit = (text: string) => setCustom((c) => c.map((t) => (t.id === cur.id ? { ...t, text } : t)));

  const copy = () => {
    const no = () => say('Copy is blocked here. Select the header text instead.', true);
    try {
      navigator.clipboard.writeText(output).then(() => say((ready ? 'Header copied.' : 'Incomplete copy made. It is marked as not for integration.')), no);
    } catch {
      no();
    }
  };

  const hint = msg.text || (locked ? 'Built-in default, read only. Copy it to make changes.' : 'Edits update the header as you type.');

  const head = (
    <PageHead
      title="Code generation"
      lede="Turn each bus definition into C or C++ structs. Every header comes from a Jinja template: start from the default, or upload your own. Only complete frames are included. A header with a mistake in it can be looked at, but is marked as not for integration."
    />
  );
  // A project without blocks has nothing of them here.
  const blocks = project.blocks?.length ? <BlocksCode target={target} /> : null;
  if (!bus) return <Page>{head}<p className="muted">No buses to generate code for.</p>{blocks}</Page>;

  return (
    <Page>
      {head}
      {lost && <p className="callout warn" role="status">{lost} is not a bus with generated code in this project. {bus} is shown.</p>}

      <section className="panel" style={{ display: 'flex', flexWrap: 'wrap', gap: '16px 36px' }}>
        <div className="stack" style={{ gap: 6 }}>
          <div style={controlLabel}>Bus</div>
          <PickOne label="Bus" options={buses.map((b) => b.name)} value={bus} onChange={(v) => { setBus(v); showRecord(v); setLost(undefined); say(''); }} />
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <div style={controlLabel}>Language</div>
          <ChipGroup<CodeLanguage>
            label="Language"
            options={[{ value: 'c', label: 'C' }, { value: 'cpp', label: 'C++' }]}
            value={lang}
            onChange={(v) => { setLang(v); say(''); }}
          />
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <div className="with-hint"><div style={controlLabel}>Struct members</div><Hint of={HINTS.structMembers} /></div>
          <ChipGroup<StructMode>
            label="Struct members"
            options={[{ value: 'values', label: 'Engineering values' }, { value: 'raw', label: 'Raw counts' }]}
            value={mode}
            onChange={(v) => { setMode(v); say(''); }}
          />
        </div>
        {canShare && (
          <label className="msg-check" style={{ alignSelf: 'flex-end' }}>
            <input type="checkbox" checked={wanted} onChange={(e) => { setShared(e.target.checked); say(''); }} />
            Shared payload headers
          </label>
        )}
        {hasExamples && (
          <label className="msg-check" style={{ alignSelf: 'flex-end' }}>
            <input type="checkbox" checked={examples} onChange={(e) => setExamples(e.target.checked)} />
            Preview with example layouts
          </label>
        )}
      </section>

      <div className="cols">
        <div style={{ flex: '1 1 480px', minWidth: 0 }}>
          <Panel title="Template">
            <div className="row" style={{ marginBottom: 10, alignItems: 'stretch' }}>
              <select
                aria-label="Template"
                value={cur.id}
                onChange={(e) => { const v = e.target.value; setPick((p) => ({ ...p, [lang]: v })); say(''); }}
                style={{ flex: '1 1 180px', minWidth: 0, minHeight: 36 }}
              >
                {all.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <Editing><button type="button" className="btn" onClick={copyDefault}>New from default</button></Editing>
              <label style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4, fontSize: 13, color: 'var(--text-2)' }}>
                <span>Upload Jinja template</span>
                <input type="file" accept=".j2,.jinja,.jinja2,.txt" onChange={upload} style={{ maxWidth: 230, color: 'var(--text)', fontSize: 12 }} />
              </label>
            </div>
            <div role="status" style={{ fontSize: 13, color: msg.text && msg.bad ? 'var(--error)' : 'var(--text-2)', marginBottom: 8 }}>{hint}</div>
            <textarea
              aria-label="Template source"
              spellCheck={false}
              wrap="off"
              value={cur.text}
              readOnly={locked}
              onChange={(e) => edit(e.target.value)}
              style={{ ...codeBox, resize: 'vertical' }}
            />
          </Panel>
        </div>
        <div style={{ flex: '1 1 480px', minWidth: 0 }}>
          <Panel title="Generated header" actions={<UntilChecked><button type="button" className={ready ? 'btn primary' : 'btn'} disabled={nothing || !!error} onClick={copy}>{ready ? 'Copy header' : 'Copy incomplete header'}</button></UntilChecked>}>
            {parts.length ? (
              <div style={{ marginBottom: 8 }}>
                <PickOne label="File" options={[headerFileName(bus, lang), ...parts.map((h) => h.file)]} value={part?.file ?? headerFileName(bus, lang)} onChange={(v) => { setFile(v); say(''); }} />
              </div>
            ) : <div className="mono secondary" style={{ marginBottom: 8 }}>{headerFileName(bus, lang)}</div>}
            {error ? (
              <div role="alert" className="callout error error" style={{ lineHeight: 1.5 }}>Template error: {error}</div>
            ) : nothing ? (
              <p className="callout">No {analog ? 'channel' : 'frame'} on {bus} is complete enough to generate. See {analog ? 'Channels' : 'Frames'} below for what each one needs.</p>
            ) : (
              <pre tabIndex={0} aria-label="Generated header" style={{ ...codeBox, height: 556 }}>{output}</pre>
            )}
            {!error && !nothing && !ready && <div className="warn" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.5 }}>Not ready for integration. The header says so at the top; the reasons are listed under {analog ? 'Channels' : 'Frames'}.</div>}
          </Panel>
        </div>
      </div>

      <Panel title={analog ? 'Channels' : 'Frames'} note={header.ready ? <span className="ok">All included</span> : <span className="warn">Not ready for integration</span>}>
        {header.problems.map((x) => <p key={x} className="error" style={{ marginBottom: 8 }}>{x}</p>)}
        <div className="scroll-x">
          <table className="t" aria-label={analog ? 'Channels' : 'Frames'} style={{ minWidth: 720 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: '26%' }}>{analog ? 'Channel' : 'Frame'}</th><th scope="col" style={{ width: '12%' }}>In the header</th>
                <th scope="col" style={{ width: '22%' }}>Frame ID</th><th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {header.definitions.map((d) => (
                <tr key={d.frameId}>
                  <th scope="row"><Go to="messages" param={d.messageId}>{d.title}{fromWhom(d.messageId)}</Go><div className="mono muted" style={{ fontWeight: 400 }}>{d.frameId}</div></th>
                  <td><span className={'badge ' + { included: 'ok', draft: 'error', omitted: 'warn', blocked: 'error' }[d.state]}>{{ included: 'Included', draft: 'Draft only', omitted: 'Left out', blocked: 'Blocked' }[d.state]}</span></td>
                  <td>{analog ? 'None' : <FrameAddress frameId={d.frameId} />}</td>
                  <td>{d.notes.length ? d.notes.join(' ') : <span className="muted">—</span>}</td>
                </tr>
              ))}
              {!header.definitions.length && <tr><td colSpan={4} className="muted">No message is on this bus.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>

      <WireCodecs bus={bus} />
      {blocks}

      <div ref={files} tabIndex={-1}><SimulinkExport /></div>
      <div ref={simulation} tabIndex={-1}><SimulationExport /></div>

      <Panel title="What a template can use">
        <div className="scroll-x">
          <table className="t" style={{ minWidth: 560 }}>
            <thead>
              <tr><th scope="col" style={{ width: '22%' }}>Name</th><th scope="col" style={{ width: '78%' }}>Holds</th></tr>
            </thead>
            <tbody>
              {USES.map(([name, holds]) => (
                <tr key={name}><th scope="row"><span className="mono">{name}</span></th><td>{holds}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </Page>
  );
}
