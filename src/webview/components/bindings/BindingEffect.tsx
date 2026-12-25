import { useMemo, useState, type ReactNode } from 'react';
import { bindingEffect } from '../../lib/bindings/follow';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';

/** In the preview of an edit: what it does to signal bindings, in numbers by target. Nothing where it touches none. */
export const BindingLines = ({ of = [] }: { of?: string[] }) => <>{of.map((text) => <p key={text}>{text}</p>)}</>;

export function BindingEffect({ before, after }: { before: Project; after: Project }) {
  return <BindingLines of={useMemo(() => bindingEffect(before, after), [before, after])} />;
}

/**
 * For an edit that counts at once, with no preview. Call `watch` just before it. The line then says what it did to
 * names, until the next edit or Undo.
 */
export function useNamesAfterEdit(): [line: ReactNode, watch: () => void] {
  const { project } = useProject();
  const [seen, setSeen] = useState<{ before: Project; after?: Project }>();
  if (seen && !seen.after && seen.before !== project) setSeen({ ...seen, after: project });
  const lines = useMemo(() => (seen?.after ? bindingEffect(seen.before, seen.after, true) : []), [seen]);
  const shown = seen?.after === project ? lines : [];
  const line = (
    <div aria-live="polite" className={shown.length ? 'callout warn' : 'sr-only'} style={shown.length ? { fontSize: 13, marginTop: 10 } : undefined}>
      <BindingLines of={shown} />
      {shown.some((text) => text.includes(' set aside: ')) && <p><Go to="software" target={{ show: 'aside' }}>Set aside</Go></p>}
    </div>
  );
  return [line, () => setSeen({ before: project })];
}
