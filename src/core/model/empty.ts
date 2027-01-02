import type { Design, Project, WholeProject } from './types';

/** What a data folder without files opens as: no records, and no history that never happened. */

const noDesign = (): Design => ({
  signals: [], subsystems: [], messages: [], devices: [], buses: [], realizations: [], roles: {}, mappings: [], discreteLinks: [], connectors: [], connectorTypes: [],
});

/** Requirement IDs made of permanent IDs, from the start. */
const newIds = () => ({ requirementIds: { scheme: 2 } });

export function emptyProject(): Project {
  const empty: WholeProject = {
    ...noDesign(), ...newIds(), committed: { ...noDesign(), ...newIds() },
    baselineLabel: 'No baseline yet', baseline: '', nextRelease: '1.0', approvals: [], approvalRecords: [], commitDraft: '', history: [], baselines: [], oldNames: { devices: {}, buses: {} },
  };
  return empty as Project;
}

const blank = (v: unknown): boolean => v === undefined || v === '' || (typeof v === 'object' && v !== null && Object.values(v).every(blank));

/** True only when there is nothing at all to lose. Every key counts, so a collection added to the model later is covered too. */
export function isEmptyProject(p: Project): boolean {
  const start = emptyProject();
  // Who last changed records that are gone is nothing to lose: the storage keeps it whatever is loaded.
  return (Object.keys(p) as (keyof Project)[]).every((k) => k === 'lastChanged' || k === 'requirementIds' || k === 'committed' || blank(p[k]) || (typeof p[k] === 'string' && p[k] === start[k])) && isEmptyDesign(p.committed);
}

/** True for a design without a single record. */
export const isEmptyDesign = (d: Design): boolean => (Object.keys(noDesign()) as (keyof Design)[]).every((k) => blank(d[k])) && blank(d.deviceTypes) && blank(d.samplingMethods) && blank(d.busTypes) && blank(d.blocks) && blank(d.blockTypes);
