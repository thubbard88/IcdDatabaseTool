import { useEffect, useState } from 'react';
import { addressProblem, frameAddress, setFrame } from '../lib/frames';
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
  const problem = text.trim() ? addressProblem(bus, text) : undefined;
  const apply = () => {
    if (problem || text.trim() === saved) return;
    update((p) => setFrame(p, frameId, { address: text.trim() || undefined }));
  };
  return (
    <>
      <input
        className="mono" value={text} placeholder={bus?.protocol === 'CAN' ? '0x18F' : '0x0001'} aria-label={`ID on the bus of ${f.label ? `${f.label}, ` : ''}${frameId}`}
        aria-invalid={!!problem} style={{ width: 110 }}
        onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()}
      />
      {problem && <div className="error" role="alert" style={{ fontSize: 12, marginTop: 4 }}>{problem}</div>}
    </>
  );
}
