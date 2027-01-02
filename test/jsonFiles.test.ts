import { describe, expect, it } from 'vitest';
import { FILES, ProjectFileError, sameFiles } from '../src/storage/jsonFiles';
import { named } from '../src/core/stored/names';
import { REMOVED } from '../src/storage/removedFiles';
import { SOFTWARE } from '../src/storage/softwareFiles';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { fromFiles, toFiles } from './present';

describe('JSON file storage', () => {
  it('round-trips the whole project', () => {
    const project = sampleProject();
    expect(named(fromFiles(toFiles(project)))).toEqual(project);
  });

  it('stores every project key in exactly one file', () => {
    const stored = [...Object.values(FILES).flat(), 'history', 'baselines', 'committed', ...REMOVED.keys, ...SOFTWARE.keys].sort();
    // These are optional: the sample has none. Of the records that have files of their own, see format4.test.ts.
    expect(stored.filter((k) => !['samplingMethods', 'deviceTypes', 'busTypes', 'requirementIds', 'dispositions', 'lastChanged', 'missingApprovals', 'releasePolicy', 'library', 'blockSettings'].includes(k))).toEqual(Object.keys(sampleProject()).filter((k) => !['devices', 'messages', 'roles', 'realizations'].includes(k)).sort());
    expect(new Set(stored).size).toBe(stored.length);
  });

  it('writes stable, indented text so diffs stay small', () => {
    const a = toFiles(sampleProject());
    const b = toFiles(sampleProject());
    expect(sameFiles(a, b)).toBe(true);
    expect(a['signals.json'].startsWith('[\n  {\n    "id": "ICD-SIG-0611"')).toBe(true);
    expect(a['signals.json'].endsWith('\n')).toBe(true);
  });

  it('changes only the file that holds what was edited', () => {
    const before = sampleProject();
    const after: Project = { ...before, roles: { ...before.roles, 'ICD-MSG-0170': { EICAS: 'P', DCU: 'S' } } };
    const a = toFiles(before);
    const b = toFiles(after);
    const changed = Object.keys({ ...a, ...b }).filter((name) => a[name] !== b[name]);
    expect(changed).toEqual(['subscriptions/ICD-SUB-0170-0002.json']);
  });

  it('names the file when one is missing or broken', () => {
    const files = toFiles(sampleProject());
    const { ['buses.json']: _gone, ...rest } = files;
    expect(() => fromFiles(rest)).toThrow(new ProjectFileError('buses.json is missing.'));
    expect(() => fromFiles({ ...files, 'signals.json': '[{' })).toThrow(/signals\.json is not valid JSON/);
    expect(() => fromFiles({ ...files, 'connectors.json': '{"connectors": []}' })).toThrow('connectors.json has no "connectorTypes".');
    expect(() => fromFiles({ ...files, 'project.json': '[]' })).toThrow('project.json must hold an object, but holds');
  });
});
