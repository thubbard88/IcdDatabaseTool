import { useMemo, useState } from 'react';
import type { InstanceDesign, InterfaceRevision } from '../../lib/instances/types';
import { exportPackage, newNamespace } from '../../lib/library/package';
import { list, plural } from '../../lib/routing';
import { saveBytes } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import { useReviewBox } from '../instances/ReviewParts';
import { Problems } from '../instances/Revisions';
import '../instances/installation.css';

/** A released interface as a file, for other projects to import. */
export function ExportPackage({ design, revision: r, onDone, onCancel }: { design: InstanceDesign; revision: InterfaceRevision; onDone: (said: string) => void; onCancel: () => void }) {
  const { project, update } = useProject();
  const box = useReviewBox();
  const [supplier, setSupplier] = useState('');
  const [source, setSource] = useState('');
  const [failed, setFailed] = useState<string[]>([]);
  const [number] = useState(() => newNamespace('x').slice(-6));
  const from = useMemo(() => project.library ?? { namespace: newNamespace(supplier, () => Number(number) - 100_000), supplier: supplier.trim() }, [project.library, supplier, number]);
  const made = useMemo(() => exportPackage(design, r.id, from, source), [design, r.id, from, source]);
  const c = made.pack?.content;
  const save = async () => {
    const got = await saveBytes(made.file, new TextEncoder().encode(made.text), 'application/json');
    if (got.outcome === 'failed') { setFailed([`${made.file} was not saved. ${got.message}`]); return; }
    if (got.outcome === 'cancelled') return;
    // Only once a file is out there with it, and then for good.
    if (!project.library && !r.origin) update((p) => (p.library ? p : { ...p, library: from }));
    onDone(`${made.file} was ${got.outcome === 'saved' ? 'saved' : 'handed to the browser'}.${!project.library && !r.origin ? ' Save the project as well, so that the next version is recognised as from the same supplier.' : ''}`);
  };
  const people = [...new Set([...(c?.interfaces ?? []), ...(c?.definitions ?? [])].flatMap((x) => (x.revisions as { released: { by: string } }[]).map((y) => y.released.by)).filter(Boolean))];
  return (
    <section ref={box} tabIndex={-1} className="callout stack" aria-label={`Export ${r.name} ${r.label}`} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <h3>Export {r.name} {r.label}</h3>
      <p>A file that other projects can import. A newer revision that is exported later is recognised there.</p>
      {r.origin ? <p>It came from {r.origin.supplier}{r.origin.source && `, ${r.origin.source}`}, and goes on as that.</p> : (
        <>
          {project.library ? <p>Supplier: {project.library.supplier}</p>
            : <label className="field" style={{ maxWidth: 420 }}><span>Supplier</span><input type="text" autoComplete="organization" value={supplier} onChange={(e) => setSupplier(e.target.value)} /><span className="muted">Kept in this project. It cannot be changed after the first export.</span></label>}
          <label className="field" style={{ maxWidth: 420 }}><span>Document it is from, if there is one</span><input type="text" autoComplete="off" value={source} onChange={(e) => setSource(e.target.value)} /></label>
        </>
      )}
      {c && <p>In the file: {list([plural(c.interfaces[0].revisions.length, 'interface revision'), plural(c.definitions.reduce((n, x) => n + x.revisions.length, 0), 'message definition revision'), plural(c.signals.length, 'signal'), plural(c.deviceTypes.length, 'LRU type')])}, with every revision they were made from. No LRUs, wiring or software variables.</p>}
      {people.length > 0 && <p className="muted">It names who released them: {list(people)}. It also holds the requirement IDs and links of the messages and signals.</p>}
      <Problems title="It cannot be exported" problems={made.problems} />
      <Problems title="Nothing was exported" problems={failed} />
      <div className="row">
        <button type="button" className="btn primary" disabled={!made.pack || (!r.origin && !from.supplier)} onClick={() => void save()}>Save file</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
