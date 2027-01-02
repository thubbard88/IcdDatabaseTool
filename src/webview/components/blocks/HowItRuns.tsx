import { useMemo, useState } from 'react';
import { executionChanges, type ExecutionChange } from '../../../core/blocks/merged';
import { nothingListed, runsSince } from '../../../core/blocks/runs';
import { same } from '../../../core/diff';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';

const TITLE = 'How the program runs';
/** So many are listed before a person asks for all. */
const FIRST = 20;

function Runs({ changes, since, none }: { changes: ExecutionChange[]; /** What it is compared with. */ since?: string; none: string }) {
  const [all, setAll] = useState(false);
  const listed = all ? changes : changes.slice(0, FIRST);
  return (
    <Panel title={TITLE} note={since && `Compared with ${since}`}>
      {!changes.length && <p className="muted">{none}</p>}
      {changes.length > 0 && <ul aria-label={TITLE} style={{ margin: 0, paddingLeft: 18 }}>{listed.map((x, i) => <li key={i}>{x.text}</li>)}</ul>}
      {listed.length < changes.length && <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => setAll(true)}>Show all {changes.length}</button>}
    </Panel>
  );
}

/** What the pending changes do to the order, the rates and the first values of the software blocks. Nothing where no block or type was changed. */
export function HowItRuns({ project, since }: { project: Project; since: string }) {
  const { committed, blocks, blockTypes } = project;
  const found = useMemo(() => {
    const as = (a: unknown, b: unknown) => a === b || same(a, b);
    return as(committed.blocks, blocks) && as(committed.blockTypes, blockTypes) ? undefined : executionChanges(committed, { blocks, blockTypes });
  }, [committed, blocks, blockTypes]);
  return found ? <Runs changes={found} since={since} none="The blocks run as before." /> : null;
}

/** The same before a release, where the last baseline is what counts: after a Git merge nothing is pending. Nothing in a project without blocks. */
export function RunsSinceBaseline({ project }: { project: Project }) {
  const found = useMemo(() => runsSince(project), [project]);
  return found ? <Runs changes={found.changes} since={found.compared ? `baseline ${found.base}` : undefined} none={nothingListed(found)} /> : null;
}
