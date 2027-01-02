import { useEffect, useMemo, useState } from 'react';
import { stillWrong } from '../../../../core/blocks/merged';
import type { Project } from '../../../../core/model/types';
import { useProject } from '../../../model/store';
import { Comparison } from './Comparison';

/**
 * Two versions of the blocks that fit as records and not together: a circle, one name twice. There is nothing to choose, so
 * it is shown and mended, or saved as it is (issue 463). It is kept here after the first Save has said it, and goes once
 * nothing of it is so any more, or something is stored.
 */
export function UnfitBlocks() {
  const { project, saved, unasked, blocked } = useProject();
  const [held, setHeld] = useState<{ stored: Project; asked: { text: string; block: string }[] }>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const asked = (unasked ?? []).flatMap((q) => (q.block === undefined ? [] : [{ text: q.text, block: q.block }]));
    if (asked.length) setHeld({ stored: saved, asked });
  }, [unasked, saved]);
  const still = useMemo(() => {
    if (!held || held.stored !== saved || blocked) return [];
    const keys = stillWrong(project, held.asked.map((q) => q.block));
    return held.asked.filter((q) => keys.has(q.block));
  }, [held, project, saved, blocked]);
  if (!still.length || !held) return null;
  return (
    <section className="panel" aria-label="The two versions do not fit together" style={{ margin: '12px 28px 0', borderColor: 'var(--warn)' }}>
      <h2>The two versions of the blocks do not fit together</h2>
      <ul>{still.map((q) => <li key={q.block}>{q.text}</li>)}</ul>
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the diagram' : 'Show it on the diagram'}</button>
      {open && <div style={{ marginTop: 10 }}><Comparison project={project} before={held.stored} after={project} names={['Stored', 'Yours with it']} /></div>}
    </section>
  );
}
