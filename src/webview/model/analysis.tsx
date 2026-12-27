import { bindingEffect } from '../../core/bindings/follow';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Analyst, type Analysis } from '../lib/analyst';
import type { CheckReport } from '../../core/checks';
import { calledNow, outcomeOf, type Outcome } from '../lib/guided/review';
import { useProject } from './store';
import type { Project } from '../../core/model/types';

/** The results of the checks for every view that shows them, and whether they are of the project on screen. See lib/analyst.ts. With `canWait` they may be pending at first, without any results. */
export function useAnalysis(canWait = false): Analysis {
  const { project, opening, analyst } = useProject();
  useSyncExternalStore(analyst.watch, analyst.version);
  const now = analyst.of(project, opening, canWait);
  useEffect(() => analyst.want(project), [analyst, project]);
  return { ...now, retry: () => analyst.retry(project) };
}

function useReport(project: Project): Omit<Analysis, 'retry'> {
  const [analyst] = useState(() => new Analyst());
  useSyncExternalStore(analyst.watch, analyst.version);
  const now = analyst.of(project, analyst, true);
  useEffect(() => analyst.want(project), [analyst, project]);
  return now;
}
/** What an edit that is not made yet would do to all that Checks shows, for a review. In a large project it is worked out a moment later. */
export function useOutcome(before: Project, after: Project = before): { state: Analysis['state']; outcome?: Outcome; error?: string; bindings: string[] } {
  const { state, reports: [a, b] = [], error } = useReports(before, after);
  const outcome = useMemo(() => a && b && outcomeOf(a, b, calledNow(before, after)), [a, b, before, after]);
  const bindings = useMemo(() => bindingEffect(before, after), [before, after]);
  return { state, outcome, error, bindings };
}

/** The reports of two versions of the project, once both are there. */
export function useReports(before: Project, after: Project): { state: Analysis['state']; reports?: [CheckReport, CheckReport]; error?: string } {
  const [was, now] = [useReport(before), useReport(after)];
  const state = was.state === 'failed' || now.state === 'failed' ? 'failed' : was.state === 'pending' || now.state === 'pending' ? 'pending' : 'current';
  return { state, error: was.error ?? now.error, ...(state === 'current' ? { reports: [was.results!.report, now.results!.report] } : {}) };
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
