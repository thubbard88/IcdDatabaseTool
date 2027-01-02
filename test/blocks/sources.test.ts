import { describe, expect, it } from 'vitest';
import { folderRefusal, namesToFind, setSourceSettings, visibilityRefusal, sourcePathOf, whereNamed } from '../../src/core/blocks/sources';
import { mergeProjects } from '../../src/core/commits';
import type { BlockSettings } from '../../src/core/model/types';
import { withBlocks } from './fixture';
import { block, blockId, in_, of, program } from './generate/programs';

/* Issue #436: the settings of the sources and generated files, and where a class or function stands. */

describe('the folders of the code', () => {
  it('are relative, with / and with .. only at the start', () => {
    for (const ok of ['src', './src/', '../src', '../../a/b', '']) expect(folderRefusal('sourceRoot', ok), ok).toBeUndefined();
    for (const [bad, why] of [['/etc', 'whole path'], ['C:/x', 'whole path'], ['a\\b', 'with /'], ['a/../b', 'only at the start'], ['a/.git/x', 'Git'], ['ab:c', 'cannot have'], ['a\nb', 'cannot have']] as const) {
      expect(folderRefusal('sourceRoot', bad), bad).toContain(why);
    }
    expect(folderRefusal('generatedFolder', '.')).toContain('project folder itself');
    expect(folderRefusal('generatedFolder', '../..')).toContain('holds the project folder');
    expect(folderRefusal('generatedFolder', '../gen')).toBeUndefined();
    expect(folderRefusal('generatedFolder', 'gen')).toContain('only generated');
    for (const ok of ['generated', './Generated/cpp']) expect(folderRefusal('generatedFolder', ok), ok).toBeUndefined();
    expect(folderRefusal('sourceRoot', 'gen')).toBeUndefined();
  });

  it('change only as given, and an empty one is taken away', () => {
    const p = { ...program([]), blockSettings: { generatedFolder: 'generated', bazel: false as const } };
    const set = setSourceSettings(p, { sourceRoot: ' ./src// ' });
    expect('project' in set && set.project.blockSettings).toEqual({ generatedFolder: 'generated', bazel: false, sourceRoot: 'src' });
    const same = setSourceSettings(p, { generatedFolder: 'generated/' });
    expect('project' in same && same.project).toBe(p);
    const gone = setSourceSettings({ ...p, blockSettings: { generatedFolder: 'generated' } }, { generatedFolder: '' });
    expect('project' in gone && 'blockSettings' in gone.project).toBe(false);
    expect(setSourceSettings(p, { sourceRoot: '/x' })).toHaveProperty('refused');
  });
});

describe('a source file', () => {
  it('is a path below the source root, also from a Bazel label', () => {
    expect(sourcePathOf('nav/filter.cpp')).toEqual({ path: 'nav/filter.cpp' });
    expect(sourcePathOf('//src/nav:filter.cpp')).toEqual({ path: 'src/nav/filter.cpp' });
    expect(sourcePathOf('//:filter.cpp')).toEqual({ path: 'filter.cpp' });
    for (const bad of ['@other//a:b.cpp', '//src/nav', '../x.cpp', '/etc/passwd', '//..:x', 'a\\b.cpp']) expect(sourcePathOf(bad), bad).toHaveProperty('why');
  });

  it('is searched for names as text, never as a pattern, and not inside a longer name', () => {
    const text = 'class FilterTest {};\r\n  class Filter : public Block {\n  void Block::step(';
    expect(whereNamed(text, ['class Filter'])).toEqual({ line: 1, column: 2, length: 12 });
    expect(whereNamed(text, ['nothing', 'Block::step'])).toEqual({ line: 2, column: 7, length: 11 });
    expect(whereNamed(text, ['.*', 'Filt.r', '('.repeat(3)])).toBeUndefined();
  });

  it('is searched for a function, a class and a method of a class', () => {
    const blocks = [block(1, 'exec', 'parent', []), block(2, 'scale', 'code', [in_('x', of('int32'))], { parent: blockId(1), source: { form: 'function' } }),
      block(3, 'filter', 'code', [], { parent: blockId(1), source: { form: 'class', symbol: 'nav::Filter' } }),
      block(4, 'update', 'code', [], { parent: blockId(1), source: { form: 'class', symbol: 'nav::Filter::update' } })];
    const p = program(blocks);
    const names = (n: number) => namesToFind(p, p.blocks!.find((b) => b.id === blockId(n))!);
    expect(names(2)).toEqual(['icd_blocks::exec::scale::Block::step', 'Block::step']);
    expect(whereNamed('struct X;\nclass Filter final : public Block {', names(3))?.line).toBe(1);
    expect(whereNamed('void Filter::update() {}', names(4))?.column).toBe(13);
  });
});

describe('who may use the libraries, and whether tests are written', () => {
  const p = withBlocks();
  const set = (change: Parameters<typeof setSourceSettings>[1], from = p) => { const r = setSourceSettings(from, change); return 'refused' in r ? r.refused : r.project.blockSettings; };

  it('takes labels of packages and groups, each once', () => {
    for (const x of ['//visibility:public', '//visibility:private', '//src/app:__pkg__', '//:__subpackages__', '//src/app', '@other//src:friends', '@@other+//src:friends', '//a-b/c.d:x/y', ':friends']) expect(visibilityRefusal([x]), x).toBeUndefined();
    expect(set({ visibility: [' //a:__pkg__ ', '', '//a:__pkg__', ':b'] })).toEqual({ ...p.blockSettings, bazelVisibility: ['//a:__pkg__', ':b'] });
  });

  it('refuses what is none, and what would end the text in the build file', () => {
    for (const x of ['', 'public', 'src/app', '//', '//src/app:', '//src//app', '//src/../app', '//src/...', '//a:b:c', '//a b', '//a"', "//a'", '//a\\', '//a\n', '//a\nload(', '//a\u2028b', '//a,//b', '["//a"]', '//a#b', '//visibility:legacy_public', '@//visibility:public', '//visibility/a:b', '$(x)', '//ä']) {
      expect(visibilityRefusal([x]), x).toContain('is not a visibility of Bazel');
    }
    expect(visibilityRefusal(['//visibility:public', '//a'])).toBe('//visibility:public stands by itself. Remove it, or the other labels.');
    expect(set({ visibility: ['//a"]'] })).toContain('is not a visibility of Bazel');
    // A long one without an end is answered at once.
    expect(visibilityRefusal([`//${'a/'.repeat(50_000)}!`])).toContain('is not a visibility');
  });

  it('changes only what is given, and takes away what is as without a setting', () => {
    const both = setSourceSettings(p, { visibility: ['//a'], tests: false });
    if ('refused' in both) throw new Error(both.refused);
    expect(both.project.blockSettings).toEqual({ ...p.blockSettings, bazelVisibility: ['//a'], tests: false });
    expect(set({ sourceRoot: '../x' }, both.project)).toMatchObject({ sourceRoot: '../x', bazelVisibility: ['//a'], tests: false });
    expect(set({ visibility: [], tests: true }, both.project)).toEqual(p.blockSettings);
    expect(setSourceSettings(both.project, { visibility: ['//a'], tests: false })).toEqual({ project: both.project });
  });

  it('are joined when two people set different ones, and asked for as a whole when both set the same one', () => {
    const own = (more: BlockSettings) => ({ ...p, blockSettings: { ...p.blockSettings, ...more } });
    const both = mergeProjects(p, own({ tests: false, retiredStatuses: ['Deleted'] }), own({ bazelVisibility: ['//a'] }));
    expect([both.conflicts, both.merged.blockSettings]).toEqual([[], { ...p.blockSettings, tests: false, retiredStatuses: ['Deleted'], bazelVisibility: ['//a'] }]);
    const one = mergeProjects(p, own({ bazelVisibility: ['//visibility:public'] }), own({ bazelVisibility: ['//a'] }));
    expect(one.conflicts.map((c) => c.path)).toEqual([['blockSettings', 'bazelVisibility']]);
    // Never a mix, which could open the libraries to everybody without anybody having said so.
    for (const choice of ['local', 'disk'] as const) expect(mergeProjects(p, own({ bazelVisibility: ['//visibility:public'] }), own({ bazelVisibility: ['//a'] }), { 'blockSettings/bazelVisibility': choice }).merged.blockSettings!.bazelVisibility).toEqual([choice === 'local' ? '//visibility:public' : '//a']);
  });
});
