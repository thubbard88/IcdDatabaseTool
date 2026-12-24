import { useEffect, useState } from 'react';
import { addressProblem, frameAddress, frameLabel, labelDoubt, setFrameAddress } from '../lib/frames';
import { addressChange, addressWords } from '../lib/protocols';
import { busByName } from '../lib/routing';
import { useProject } from '../model/store';

/** Shows a frame's address on the bus, and lets it be set. Applied when the box is left or Enter is pressed. */
export function FrameAddress({ frameId }: { frameId: string }) {
  const { project, update } = useProject();
  const r = project.realizations.find((x) => x.frames.some((f) => f.id === frameId));
  const f = r?.frames.find((x) => x.id === frameId);
  const bus = r && busByName(project, r.bus);
  const saved = f ? frameAddress(bus, f) ?? '' : '';
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  if (!r || !f) return null;
  const label = frameLabel(bus, f);
  const problem = text.trim() ? addressProblem(bus, text) : undefined;
  // A stored label in doubt leaves the box empty, so it is only settled by typing one.
  const shown = problem ?? (text.trim() ? undefined : labelDoubt(bus, f));
  const apply = () => {
    if (problem || text.trim() === saved) return;
    // 206 typed over 0206 is the same label, so there is nothing to change.
    if (saved && addressChange(bus, f, text).address === saved) { setText(saved); return; }
    if (!update((p) => setFrameAddress(p, frameId, text))) setText(saved);
  };
  return (
    <>
      <input
        className="mono" value={text} placeholder={addressWords(bus).placeholder} aria-label={`ID on the bus of ${label ? `${label}, ` : ''}${frameId}`}
        aria-invalid={!!shown} style={{ width: addressWords(bus).placeholder.length > 6 ? 140 : 110 }}
        onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()}
      />
      {shown && <div className="error" role="alert" style={{ fontSize: 12, marginTop: 4 }}>{shown}</div>}
    </>
  );
}
