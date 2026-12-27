import { useMemo, useRef, useState } from 'react';
import { catalogueOf, foundText, importNames, readChannels, resolveNames, unassignedText } from '../../../core/bindings/names';
import { plural } from '../../../core/routing';
import { saveFile } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import { UntilChecked } from '../UntilChecked';
import type { Target } from '../../../core/model/types';

const SHOWN = 200;
type Chosen = { kind: 'channels' | 'names'; file: string; text: string };

/** Of one recorder, in the Details of its page: the catalogue of its names, out and in, and the lookup against a channel list. */
export function RecorderNames({ target: t }: { target: Target }) {
  const { project: p, update } = useProject();
  const [chosen, setChosen] = useState<Chosen>();
  const [said, setSaid] = useState('');
  const channelsAt = useRef<HTMLInputElement>(null);
  const namesAt = useRef<HTMLInputElement>(null);

  const exportIt = () => {
    const { name, text, catalogue, unassigned } = catalogueOf(p, t.id);
    saveFile(name, text, 'application/json');
    setSaid(`Catalogue ${catalogue.sha256.slice(0, 12)} of ${t.name}: ${plural(Object.keys(catalogue.names).length, 'name')}. ${unassignedText(unassigned)}`.trim());
  };
  const pick = (kind: Chosen['kind']) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) { setSaid(''); setChosen({ kind, file: f.name, text: await f.text() }); }
  };

  return (
    <div className="stack">
      <div className="row">
        <button type="button" className="btn" aria-label={`Test against a channel list: ${t.name}`} onClick={() => channelsAt.current?.click()}>Test against a channel list</button>
        <UntilChecked><button type="button" className="btn" aria-label={`Export catalogue of ${t.name}`} onClick={exportIt}>Export catalogue</button></UntilChecked>
        <button type="button" className="btn" aria-label={`Import names of ${t.name}`} onClick={() => namesAt.current?.click()}>Import names</button>
        <input ref={channelsAt} type="file" accept=".csv,.txt,text/csv,text/plain" hidden aria-label={`Channel list for ${t.name}`} onChange={pick('channels')} />
        <input ref={namesAt} type="file" accept=".json,application/json" hidden aria-label={`Catalogue to import for ${t.name}`} onChange={pick('names')} />
      </div>
      {said && <p className="muted" role="status">{said}</p>}
      {chosen?.kind === 'channels' && <Tested project={p} target={t} chosen={chosen} onClose={() => setChosen(undefined)} />}
      {chosen?.kind === 'names' && (
        <Imported
          project={p} target={t} chosen={chosen} onClose={(done) => { setChosen(undefined); setSaid(done ?? ''); }}
          onApply={() => update((x) => importNames(x, t.id, chosen.text).project)}
        />
      )}
    </div>
  );
}

interface Shown { project: ReturnType<typeof useProject>['project']; target: Target; chosen: Chosen }

/** What reading a file gives, or why it cannot be read. */
function tried<T>(f: () => T): { made: T; why?: never } | { why: string; made?: never } {
  try { return { made: f() }; } catch (e) { return { why: e instanceof Error ? e.message : String(e) }; }
}

function Tested({ project: p, target: t, chosen, onClose }: Shown & { onClose: () => void }) {
  const read = useMemo(() => tried(() => { const { catalogue, unassigned } = catalogueOf(p, t.id); return { found: resolveNames(catalogue, readChannels(chosen.text)), unassigned }; }), [p, t.id, chosen.text]);
  const signal = (id: string) => p.signals.find((s) => s.id === id)?.name ?? id;
  const lru = (id: string) => p.devices.find((d) => (d.uid ?? d.id) === id)?.id ?? id;
  const open = read.made?.found.filter((x) => x.level === 'error').length ?? 0;
  return (
    <section className="stack bd-csv" aria-label="Test of the names">
      <p role="status">
        <b>{chosen.file}</b>: {read.why ?? `${plural(read.made!.found.length, 'name')} looked up, ${open} unresolved. ${unassignedText(read.made!.unassigned)}`.trim()} Nothing is changed.
      </p>
      {read.made && read.made.found.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t" aria-label="Names looked up">
            <thead><tr><th scope="col">LRU</th><th scope="col">Signal</th><th scope="col">Result</th></tr></thead>
            <tbody>
              {[...read.made.found].sort((a, b) => Number(a.level === 'ok') - Number(b.level === 'ok')).slice(0, SHOWN).map((x) => (
                <tr key={x.id}><th scope="row">{lru(x.entry.lru)}</th><td>{signal(x.entry.signal)}</td><td className={x.level === 'ok' ? undefined : x.level}>{foundText(x.found)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div><button type="button" className="btn" onClick={onClose}>Close</button></div>
    </section>
  );
}

function Imported({ project: p, target: t, chosen, onApply, onClose }: Shown & { onApply: () => void; onClose: (said?: string) => void }) {
  const read = useMemo(() => tried(() => importNames(p, t.id, chosen.text)), [p, t.id, chosen.text]);
  const changes = read.made?.changes ?? [];
  const names = (b: { path: string; alternates?: string[] }) => [b.path, ...(b.alternates ?? [])].join(', ');
  /** Whose names they are. */
  const of = (id: string) => {
    const b = p.signalBindings!.find((x) => x.id === id)!;
    return { lru: p.devices.find((d) => (d.uid ?? d.id) === b.device)?.id ?? b.device, signal: p.signals.find((s) => s.id === b.signalId)?.name ?? b.signalId };
  };
  return (
    <section className="stack bd-csv" aria-label="Import of names">
      <p role="status">
        <b>{chosen.file}</b>: {read.why ?? (changes.length ? `${plural(changes.length, 'binding')} would get other names.` : 'No name would change.')}
        {read.made?.edited && ' The file was changed after it was exported.'} Nothing is changed yet.
      </p>
      {read.made?.refused.map((r) => <p key={r.id} className="error">{r.why}</p>)}
      {changes.length > 0 && (
        <div className="scroll-x bd-csv-list">
          <table className="t" aria-label="Changes of the names">
            <thead><tr><th scope="col">LRU</th><th scope="col">Signal</th><th scope="col">Now</th><th scope="col">From the file</th></tr></thead>
            <tbody>{changes.slice(0, SHOWN).map((c) => { const at = of(c.id); return <tr key={c.id}><th scope="row">{at.lru}</th><td>{at.signal}</td><td className="mono">{names(c.was)}</td><td className="mono">{names(c.now)}</td></tr>; })}</tbody>
          </table>
        </div>
      )}
      <div className="row">
        <button type="button" className={'btn' + (changes.length ? ' primary' : '')} disabled={!changes.length} onClick={() => { onApply(); onClose(`Names of ${plural(changes.length, 'binding')} imported. Save to keep them.`); }}>Apply names</button>
        <button type="button" className="btn" onClick={() => onClose()}>Cancel</button>
      </div>
    </section>
  );
}
