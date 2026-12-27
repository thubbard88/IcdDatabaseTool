import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { DEFAULT_CODEC, type CodecOptions } from '../../core/codec/cCodec';
import { filesFor, workingSource, type CodecLanguage } from '../../core/codec/codecFiles';
import { HINTS } from '../lib/hints';
import { Go } from '../lib/router';
import { saveFile } from '../lib/saveFile';
import { useProject } from '../model/store';
import { Hint } from './Hint';
import { ChipGroup, Panel } from './ui';
import { UntilChecked } from './UntilChecked';

const label: CSSProperties = { fontSize: 13, color: 'var(--muted)' };

/** What can be chosen about a codec. The label matters to ARINC 429 only. */
export function CodecChoices({ value, words, onChange }: { value: CodecOptions; words: boolean; onChange: (o: CodecOptions) => void }) {
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <div className="with-hint"><div style={label}>Values out of range</div><Hint of={HINTS.wireRange} /></div>
        <ChipGroup<CodecOptions['outOfRange']> label="Values out of range" options={[{ value: 'refuse', label: 'Refuse' }, { value: 'clip', label: 'Clip' }]} value={value.outOfRange} onChange={(outOfRange) => onChange({ ...value, outOfRange })} />
      </div>
      {words && (
        <div className="stack" style={{ gap: 6 }}>
          <div className="with-hint"><div style={label}>ARINC 429 label</div><Hint of={HINTS.wireLabel} /></div>
          <ChipGroup<CodecOptions['label']> label="ARINC 429 label" options={[{ value: 'sent', label: 'As sent' }, { value: 'number', label: 'As a number' }]} value={value.label} onChange={(x) => onChange({ ...value, label: x })} />
        </div>
      )}
    </>
  );
}

/** On Code: the code between values and bytes. Off until it is asked for. */
export function WireCodecs({ bus }: { bus: string }) {
  const [on, setOn] = useState(false);
  return (
    <Panel title="Wire codec">
      <label className="msg-check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />Generate the code between values and bytes</label>
      <p className="muted" style={{ marginTop: 6, fontSize: 13 }}>For CAN, CAN FD and ARINC 429: C99 that also compiles as C++, with test vectors, or Python. For CAN and CAN FD also a Wireshark dissector. The header above stays the same.</p>
      {on && <Files bus={bus} />}
    </Panel>
  );
}

function Files({ bus }: { bus: string }) {
  const { project } = useProject();
  const [language, setLanguage] = useState<CodecLanguage>('c');
  const [options, setOptions] = useState(DEFAULT_CODEC);
  const [pick, setPick] = useState(0);
  const [said, setSaid] = useState('');
  const { files, wire, ready } = useMemo(() => filesFor(project, bus, language, options, workingSource(project)), [project, bus, language, options]);
  const file = files[pick];
  useEffect(() => setSaid(''), [file]);
  const copy = () => {
    const no = () => setSaid('Copy is blocked here. Select the text instead.');
    try { navigator.clipboard.writeText(file.text).then(() => setSaid(ready ? 'File copied.' : 'File copied. It is marked as not for integration.'), no); } catch { no(); }
  };
  return (
    <div className="stack" style={{ gap: 14, marginTop: 14 }}>
      <ChipGroup<CodecLanguage> label="Language of the codec" options={[{ value: 'c', label: 'C and C++' }, { value: 'python', label: 'Python' }, { value: 'wireshark', label: 'Wireshark' }]} value={language} onChange={(x) => { setLanguage(x); setPick(0); }} />
      {!wire.problems.length && language !== 'wireshark' && <div className="row" style={{ gap: '12px 36px', alignItems: 'flex-end' }}><CodecChoices value={options} words={wire.protocol === 'ARINC 429'} onChange={setOptions} /></div>}
      {wire.problems.map((x) => <p key={x} className="callout warn">{x}</p>)}
      {wire.refused.length > 0 && (
        <div className="scroll-x">
          <table className="t" aria-label="Frames without a codec" style={{ minWidth: 560 }}>
            <thead><tr><th scope="col" style={{ width: '30%' }}>Left out</th><th scope="col">Why</th></tr></thead>
            <tbody>{wire.refused.map((r) => (
              <tr key={r.frameId}><th scope="row"><Go to="messages" param={r.messageId}>{r.title}</Go><div className="mono muted" style={{ fontWeight: 400 }}>{r.frameId}</div></th><td>{r.reasons.join(' ')}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {file ? (
        <>
          <div className="row">
            <ChipGroup label="File of the codec" options={files.map((f, i) => ({ value: String(i), label: f.name }))} value={String(pick)} onChange={(v) => setPick(Number(v))} />
            <UntilChecked><button type="button" className="btn" onClick={() => saveFile(file.name, file.text, file.type)}>Save file</button></UntilChecked>
            <UntilChecked><button type="button" className="btn" onClick={copy}>{ready ? 'Copy file' : 'Copy incomplete file'}</button></UntilChecked>
            <span role="status" style={{ fontSize: 13 }}>{said}</span>
          </div>
          {!ready && <p className="warn" style={{ fontSize: 13 }}>Not ready for integration. The files say so at the top, and do not {language === 'c' ? 'compile unless ICD_WIRE_ALLOW_INCOMPLETE is defined' : 'load unless the environment has ICD_WIRE_ALLOW_INCOMPLETE'}.</p>}
          <pre tabIndex={0} aria-label="Generated codec" style={{ height: 420, margin: 0, padding: 12, overflow: 'auto', fontFamily: 'var(--mono)', fontSize: 12, lineHeight: 1.55, background: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 4 }}>{file.text}</pre>
        </>
      ) : !wire.problems.length && <p className="callout">No frame on {bus} is complete enough for a codec.</p>}
    </div>
  );
}
