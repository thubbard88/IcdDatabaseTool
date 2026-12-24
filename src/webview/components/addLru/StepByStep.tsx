import { defineLruFor } from '../../lib/addLruSession';
import { ADD_SIGNAL } from '../../lib/addSignalSession';
import { useProject } from '../../model/store';

/** Opens the guided workflow for an LRU that a draft only names. */
export function StepByStep({ name, caller = ADD_SIGNAL }: { name: string; caller?: string }) {
  const { project, opening, source } = useProject();
  return <button type="button" className="btn" title="Its hardware, ports, wiring and sampling, step by step" onClick={() => defineLruFor(caller, project, { opening, folder: source.folder }, name)}>Add {name}</button>;
}
