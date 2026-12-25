import { useMemo, useState } from 'react';
import { newlyReleased } from '../../src/webview/lib/instances/revisions';
import type { InstanceDesign, NewId } from '../../src/webview/lib/instances/types';
import type { InstanceView } from '../../src/webview/lib/instances/view';
import { inStore } from './withView';

/** An InstanceView that keeps its design by itself, for tests and pictures of a screen without the store of the app. */
export function useLocalView(initial: InstanceDesign): InstanceView {
  const [design, setDesign] = useState(initial);
  return useMemo(() => {
    let n = 0;
    const newId: NewId = (kind, within) => `${within ? `${within}-` : 'ICD-'}${kind.toUpperCase()}-${900001 + n++}`;
    return {
      design, project: inStore(design),
      release(edit, done) {
        const made = edit(design);
        if (made.problems.length) return done({ ok: false, problems: made.problems });
        setDesign(made.design);
        done({ ok: true, names: newlyReleased(design, made.design), project: inStore(made.design) });
      },
      run(edit) {
        const done = edit(design, newId);
        if (!done.problems.length) setDesign(done.design);
        return done;
      },
    };
  }, [design]);
}
