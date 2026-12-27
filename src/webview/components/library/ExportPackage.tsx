import { useMemo, useState } from 'react';
import type { InstanceDesign, InterfaceRevision } from '../../../core/instances/types';
import { exportPackage, newNamespace } from '../../../core/library/package';
import { list, plural } from '../../../core/routing';
import { saveBytes } from '../../lib/saveFile';
import { useProject } from '../../model/store';
import { useReviewBox } from '../instances/ReviewParts';
import { Problems } from '../instances/Revisions';
import '../instances/installation.css';
import { UntilChecked } from '../UntilChecked';

/** A released interface as a file, for other projects to import. */
export function ExportPackage({ design, revision: r, onDone, onCancel }: { design: InstanceDesign; revision: InterfaceRevision; onDone: (said: string) => void; onCancel: () => void }) {
  const { project, update } = useProject();
  const box = useReviewBox();
  const [supplier, setSupplier] = useState('');
  const [source, setSource] = useState('');
  const [requirements, setRequirements] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [number] = useState(() => newNamespace('x').slice(-6));
  const from = useMemo(() => project.library ?? { namespace: newNamespace(supplier, () => Number(number) - 100_000), supplier: supplier.trim() }, [project.library, supplier, number]);
  const made = useMemo(() => exportPackage(design, r.id, from, source, requirements), [design, r.id, from, source, requirements]);
  const c = made.pack?.content;
  const told = c ? new Set([...c.definitions.flatMap((x) => x.revisions), ...c.signals].flatMap((x) => x.requirements ?? []).map((x) => x.id)).size : 0;
  const save = async () => {
    const got = await saveBytes(made.file, new TextEncoder().encode(made.text), 'application/json');
    if (got.outcome === 'failed') { setFailed([`${made.file} was not saved. ${got.message}`]); return; }
    if (got.outcome === 'cancelled') return;
    // Only once a file is out there with it, and then for good.
    if (!project.library && !r.origin) update((p) => (p.library ? p : { ...p, library: from }));
    onDone(`${made.file} was ${got.outcome === 'saved' ? 'saved' : 'handed to the browser'}.${!project.library && !r.origin ? ' Save the project as well, so that the next version is recognised as from the same supplier.' : ''}`);
  };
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
      {c && <p>In the file: {list([plural(c.interfaces[0].revisions.length, 'description revision'), plural(c.definitions.reduce((n, x) => n + x.revisions.length, 0), 'message definition revision'), plural(c.signals.length, 'signal'), plural(c.deviceTypes.length, 'LRU type')])}, with every revision they were made from. No LRUs, wiring or software variables.</p>}
      <label className="inst-tick"><input type="checkbox" checked={requirements} onChange={(e) => setRequirements(e.target.checked)} /><span>Put in the IDs, titles and links of the requirements that the messages and signals name</span></label>
      <p className="muted">{!requirements ? 'Requirements are left out.' : told ? `${plural(told, 'requirement')} in the file, with the links they have.` : 'The messages and signals name no requirements.'} The file says when each revision was released and by which supplier. It names no people: who released it and who owns a signal are left out. Descriptions go along as they are written.</p>
      <Problems title="It cannot be exported" problems={made.problems} />
      <Problems title="Nothing was exported" problems={failed} />
      <div className="row">
        <UntilChecked><button type="button" className="btn primary" disabled={!made.pack || (!r.origin && !from.supplier)} onClick={() => void save()}>Save file</button></UntilChecked>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
