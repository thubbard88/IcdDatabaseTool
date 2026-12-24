import { useEffect, useSyncExternalStore } from 'react';
import type { Analysis } from '../lib/analyst';
import { useProject } from './store';

/** The results of the checks for every view that shows them, and whether they are of the project on screen. See lib/analyst.ts. With `canWait` they may be pending at first, without any results. */
export function useAnalysis(canWait = false): Analysis {
  const { project, opening, analyst } = useProject();
  useSyncExternalStore(analyst.watch, analyst.version);
  const now = analyst.of(project, opening, canWait);
  useEffect(() => analyst.want(project), [analyst, project]);
  return { ...now, retry: () => analyst.retry(project) };
}

/** Says in words when results are not of the project on screen. Nothing while they are. */
export function AnalysisNote() {
  const { state, results, error, retry } = useAnalysis();
  return (
    <div role="status">
      {state === 'pending' && <p className="callout warn">Checking… {results ? 'What is shown is from before your last edit.' : ''}</p>}
      {state === 'failed' && <p className="callout error">The checks could not be run: {error} {results ? 'What is shown is from an earlier version of the project.' : ''} <button type="button" className="btn" onClick={retry}>Try again</button></p>}
    </div>
  );
}
