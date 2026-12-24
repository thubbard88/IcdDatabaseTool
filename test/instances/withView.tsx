import { useEffect, type ReactNode } from 'react';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import type { InstanceView } from '../../src/webview/lib/instances/view';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import { view } from './fixtures';
import { useLocalView } from './localView';

/** A screen that reads the present form from the store and the instances from an InstanceView, with the two kept alike. */
export function WithView({ design, seen, children }: { design: InstanceDesign; /** Told of the design after each edit. */ seen?: (d: InstanceDesign) => void; children: (v: InstanceView) => ReactNode }) {
  return <ProjectProvider initial={view(design)}><Inner design={design} seen={seen}>{children}</Inner></ProjectProvider>;
}
function Inner({ design, seen, children }: { design: InstanceDesign; seen?: (d: InstanceDesign) => void; children: (v: InstanceView) => ReactNode }) {
  const { update } = useProject();
  const local = useLocalView(design);
  useEffect(() => { seen?.(local.design); }, [local.design]);
  return children({
    design: local.design,
    run(edit) {
      const done = local.run(edit);
      if (!done.problems.length) update((p) => ({ ...view(done.design), history: p.history, baselines: p.baselines }));
      return done;
    },
  });
}
