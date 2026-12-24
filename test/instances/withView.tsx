import { useEffect, type ReactNode } from 'react';
import { withDesign } from '../../src/storage/records';
import type { InstanceDesign } from '../../src/webview/lib/instances/types';
import { useInstances } from '../../src/webview/model/instances';
import { ProjectProvider } from '../../src/webview/model/store';
import { view } from './fixtures';

/** What the store of the app holds of a design, with its records. */
export const inStore = (d: InstanceDesign) => withDesign(view(d), d);

/** Screens as in the app, on a project that holds this design. */
export function Holding({ design, seen, children }: { design: InstanceDesign; /** Told of the design after each edit. */ seen?: (d: InstanceDesign) => void; children: ReactNode }) {
  return <ProjectProvider initial={inStore(design)}>{seen && <Tell seen={seen} />}{children}</ProjectProvider>;
}
function Tell({ seen }: { seen: (d: InstanceDesign) => void }) {
  const { design } = useInstances();
  useEffect(() => seen(design), [design, seen]);
  return null;
}
