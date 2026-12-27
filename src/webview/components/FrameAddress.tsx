import { useEffect, useRef } from 'react';
import { frameReach, setFrameFor } from '../../core/frameReach';
import { ownedOnPage, valuesOnPage } from '../lib/editPlaces';
import { addressProblem, frameAddress, frameLabel, labelDoubt, setFrameAddress } from '../../core/frames';
import { addressIsLabel } from '../../core/instances/sharedEdit';
import { addressChange, addressWords } from '../../core/protocols';
import { busByName } from '../../core/routing';
import { Go } from '../lib/router';
import { useInstances } from '../model/instances';
import { useProject } from '../model/store';
import type { Project } from '../../core/model/types';
import { useEdit } from './instances/SharedGate';
import { useUnapplied } from './Unapplied';
import { Editing, useReadOnly } from './readOnly/Editing';
import { useTyped } from './readOnly/useTyped';

/** Shows a frame's address on the bus, and lets it be set. Applied when the box is left or Enter is pressed. */
export function FrameAddress({ frameId }: { frameId: string }) {
  const { project } = useProject();
  const edit = useEdit();
  const { design } = useInstances();
  const readOnly = useReadOnly();
  const r = project.realizations.find((x) => x.frames.some((f) => f.id === frameId));
  const f = r?.frames.find((x) => x.id === frameId);
  const bus = r && busByName(project, r.bus);
  const saved = f ? frameAddress(bus, f) ?? '' : '';
  const box = useRef<HTMLInputElement>(null);
  const typed = useTyped({
    value: saved, readOnly, box, key: `address-kept:${frameId}`, name: `Frame ID of ${frameId}`,
    apply: (text) => {
      const no = addressProblem(bus, text);
      if (no !== undefined && text.trim()) return no;
      // 206 typed over 0206 is the same label, so there is nothing to change.
      if (!f || text.trim() === saved || (saved && addressChange(bus, f, text).address === saved)) return undefined;
      const reach = addressIsLabel(bus) ? undefined : frameReach(project, frameId, 'address');
      const own = reach?.permitted ? { lru: reach.lru, what: 'frame ID', onPage: valuesOnPage(design, r!.messageId) !== undefined, change: (p: Project) => setFrameFor(p, frameId, 'address', true, addressChange(bus, f, text)) } : undefined;
      edit((p) => setFrameAddress(p, frameId, text), undefined, own);
      return undefined;
    },
  });
  // A value from elsewhere takes the place of what was typed, unless that is being kept.
  useEffect(() => { if (!typed.keeps()) typed.drop(); }, [saved]);
  const text = typed.draft ?? saved;
  const problem = f && text.trim() ? addressProblem(bus, text) : undefined;
  // A value that cannot be applied is only in this box, so leaving it asks. One that can is applied as the box is left.
  useUnapplied(`address:${frameId}`, `Frame ID of ${frameId}`, !!problem && text !== saved);
  if (!r || !f) return null;
  const label = frameLabel(bus, f);
  // A stored label in doubt leaves the box empty, so it is only settled by typing one.
  const shown = problem ?? typed.note ?? (text.trim() ? undefined : labelDoubt(bus, f));
  const apply = (meant?: boolean) => { if (!problem) typed.commit(meant); };
  const lru = ownedOnPage(design, frameId, 'address');
  if (lru) {
    return (
      <>
        <span className="mono">{saved}</span>
        <div className="muted" style={{ fontSize: 12 }}>{lru} has its own, so it is changed <Go to="devices" param={lru} target={{ show: 'published' }} comeBack={{ label: 'the message' }}>on {lru}</Go>.</div>
      </>
    );
  }
  return (
    <Editing>
    <>
      <input
        ref={box} className="mono" data-box={`address:${frameId}`} value={text} placeholder={addressWords(bus).placeholder} aria-label={`Frame ID of ${label ? `${label}, ` : ''}${frameId}`}
        aria-invalid={!!shown} style={{ width: addressWords(bus).placeholder.length > 6 ? 140 : 110 }}
        onChange={(e) => typed.type(e.target.value)} onBlur={() => apply()} onKeyDown={(e) => e.key === 'Enter' && apply(true)}
      />
      {shown && <div className="error" role="alert" style={{ fontSize: 12, marginTop: 4 }}>{shown}</div>}
    </>
    </Editing>
  );
}
