import { setDeviceSampling } from '../src/webview/lib/sampling';
import type { ReportInput } from '../src/webview/lib/report/reportModel';
import { NO_FILTER } from '../src/webview/lib/report/scope';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

/** The case of issue #23: the sample, with receivers configured and one message shown. */
export const issueProject = (): Project =>
  [['FCC-A', 40], ['FCC-B', 200], ['EICAS', 25]].reduce((p, [id, rateHz]) => setDeviceSampling(p, id as string, { method: 'zoh', rateHz: rateHz as number }), sampleProject());

export const CANDIDATE = { ref: { realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1', signal: 'ICD-SIG-0611', receiver: 'FCC-A' }, values: { frameHz: 100, receiverHz: 100 } };

export const inputFor = (project: Project, change: Partial<ReportInput> = {}): ReportInput => ({
  project, source: { kind: 'working', unsaved: false }, scope: { kind: 'project' }, filter: NO_FILTER, breakdown: 'limiting', now: new Date('2026-12-23T22:05:09Z'), timeZone: 'America/Los_Angeles', ...change,
});

export const issueInput = (change: Partial<ReportInput> = {}): ReportInput =>
  inputFor(issueProject(), { scope: { kind: 'message', id: 'ICD-MSG-0142' }, candidate: CANDIDATE, source: { kind: 'working', unsaved: true }, projectName: 'ICD Workbench sample', ...change });
