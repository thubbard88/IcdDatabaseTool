import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataFolder } from '../src/extension/dataFolder';

describe('dataFolder', () => {
  it('resolves a relative path against the workspace', () => {
    expect(dataFolder('icd', '/work/aircraft', '/home/u')).toBe(join('/work/aircraft/icd'));
    expect(dataFolder('.', '/work/aircraft', '/home/u')).toBe(join('/work/aircraft'));
  });
  it('uses an absolute path as given, with or without a workspace', () => {
    expect(dataFolder('/data/icd', '/work/aircraft', '/home/u')).toBe('/data/icd');
    expect(dataFolder('/data/icd', undefined, '/home/u')).toBe('/data/icd');
  });
  it('expands ~ to the home folder', () => {
    expect(dataFolder('~/icd-data', undefined, '/home/u')).toBe(join('/home/u/icd-data'));
    // As people write it on Windows. Elsewhere a backslash is part of a name.
    expect(dataFolder(`~${sep}icd-data`, '/work/aircraft', '/home/u')).toBe(join('/home/u/icd-data'));
    expect(dataFolder('~', undefined, '/home/u')).toBe(join('/home/u'));
  });
  it('has no folder for a relative path without a workspace, or an empty setting', () => {
    expect(dataFolder('icd', undefined, '/home/u')).toBeUndefined();
    expect(dataFolder('  ', '/work/aircraft', '/home/u')).toBeUndefined();
  });
});
