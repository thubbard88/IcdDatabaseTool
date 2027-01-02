import { describe, expect, it } from 'vitest';
import { folderRefusal, namesToFind, setSourceSettings, sourcePathOf, whereNamed } from '../../src/core/blocks/sources';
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
