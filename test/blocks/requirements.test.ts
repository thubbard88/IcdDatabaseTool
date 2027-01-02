// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { moveBlock, removeBlock, renameBlock, type Result } from '../../src/core/blocks/edit';
import { blockById } from '../../src/core/blocks/find';
import { againstList, allocateRequirement, handOverRequirement, ownersOf, ownRequirement, removeRequirement, requirementRows, requirementsLost, requirementsToTest, setRequirements, setRequirementSettings } from '../../src/core/blocks/requirements';
import { judge, runChecks } from '../../src/core/checks';
import { analyse } from '../../src/core/checks/analysis';
import { blockRequirementRules } from '../../src/core/checks/blockRequirements';
import type { Project } from '../../src/core/model/types';
import { readRequirements } from '../../src/core/requirementsList/list';
import { rulesOf } from '../../src/core/requirementsList/report';
import { sampleProject } from '../../src/webview/model/sample';
import { BLOCK, withBlocks } from './fixture';

/* Issue #443: which block owns a low-level requirement, and which blocks a high-level one is allocated to. */

/** Any write to it, or to anything in it, throws. */
function frozen<T>(x: T): T {
  if (typeof x === 'object' && x !== null) { Object.values(x).forEach(frozen); Object.freeze(x); }
  return x;
}
/** `nav_filter` owns LLR-1 and has HLR-1. No other block of the program has a requirement. */
const p: Project = frozen(withBlocks());
const done = (r: Result): Project => { if ('refused' in r) throw new Error(r.refused); return r.project; };
const why = (r: Result): string => ('refused' in r ? r.refused : 'not refused');
const block = (x: Project, id: string) => blockById(x, id)!;
/** As after a Git merge, where nothing has refused it. */
const twoOwners = (): Project => ({ ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, lowLevel: [{ id: 'LLR-1' }] } : b)) });

describe('owning and allocating', () => {
  it('adds to the list of the block, by ID, and keeps all other objects', () => {
    const q = done(ownRequirement(p, BLOCK.monitor, { id: ' LLR-3 ', title: ' Watch  the altitude ' }));
    const r = done(ownRequirement(q, BLOCK.monitor, { id: 'LLR-2', url: 'https://example.com/LLR-2' }));
    expect(block(r, BLOCK.monitor).lowLevel).toEqual([{ id: 'LLR-2', url: 'https://example.com/LLR-2' }, { id: 'LLR-3', title: 'Watch the altitude' }]);
    expect(r.blocks!.filter((b, i) => b !== p.blocks![i]).map((b) => b.id)).toEqual([BLOCK.monitor]);
    expect(r.signals).toBe(p.signals);
  });
  it('allocates one high-level requirement to many blocks', () => {
    const q = done(allocateRequirement(p, BLOCK.monitor, { id: 'HLR-1' }));
    expect(block(q, BLOCK.monitor).highLevel).toEqual([{ id: 'HLR-1' }]);
    expect(block(q, BLOCK.filter)).toBe(block(p, BLOCK.filter));
  });
  it('lets one ID be owned and allocated', () => {
    expect(block(done(allocateRequirement(p, BLOCK.filter, { id: 'LLR-1' })), BLOCK.filter).highLevel!.map((r) => r.id)).toEqual(['HLR-1', 'LLR-1']);
  });
  it('refuses a second owner, and names the block that owns it', () => {
    const said = 'Block exec.nav_filter owns LLR-1 already. Each low-level requirement has one owner. Take it away there, or hand it over.';
    expect(why(ownRequirement(p, BLOCK.monitor, { id: 'LLR-1' }))).toBe(said);
    expect(why(setRequirements(p, BLOCK.monitor, { lowLevel: [{ id: 'LLR-1' }] }))).toBe(said);
  });
  it('still changes a title where a merge has left two owners', () => {
    const q = done(ownRequirement(twoOwners(), BLOCK.monitor, { id: 'LLR-1', title: 'Again' }));
    expect(block(q, BLOCK.monitor).lowLevel).toEqual([{ id: 'LLR-1', title: 'Again' }]);
  });
  it('refuses what is not an entry, with a sentence', () => {
    expect(why(ownRequirement(p, BLOCK.monitor, { id: '  ' }))).toMatch(/Enter the requirement ID/);
    expect(why(ownRequirement(p, BLOCK.monitor, { id: 'A;B' }))).toMatch(/semicolon/);
    expect(why(ownRequirement(p, BLOCK.monitor, { id: 'LLR-2', url: 'javascript:alert(1)' }))).toMatch(/web address/);
    expect(why(setRequirements(p, BLOCK.monitor, { highLevel: [{ id: 'H' }, { id: ' H' }] }))).toBe('H is in the list twice.');
    for (const r of [ownRequirement(p, 'ICD-BLK-999999', { id: 'a' }), removeRequirement(p, 'ICD-BLK-999999', 'low', 'a'), handOverRequirement(p, 'LLR-1', 'ICD-BLK-999999')]) expect(why(r)).toMatch(/not there/);
  });
  it('takes away, and then has no list', () => {
    const q = done(removeRequirement(p, BLOCK.filter, 'low', 'LLR-1'));
    expect(block(q, BLOCK.filter)).not.toHaveProperty('lowLevel');
    expect(block(q, BLOCK.filter).highLevel).toBe(block(p, BLOCK.filter).highLevel);
    expect(done(setRequirements(q, BLOCK.filter, { highLevel: undefined })).blocks!.find((b) => b.id === BLOCK.filter)).not.toHaveProperty('highLevel');
  });
  it('gives the project itself when nothing changes', () => {
    const same = [
      ownRequirement(p, BLOCK.filter, { id: 'LLR-1' }), allocateRequirement(p, BLOCK.filter, { id: 'HLR-1' }), removeRequirement(p, BLOCK.filter, 'low', 'LLR-9'),
      setRequirements(p, BLOCK.filter, {}), setRequirements(p, BLOCK.monitor, { lowLevel: [] }), handOverRequirement(p, 'LLR-1', BLOCK.filter),
    ];
    same.forEach((r, i) => expect(done(r), `edit ${i}`).toBe(p));
  });
  it('hands ownership over, with title and address', () => {
    const q = done(handOverRequirement(p, 'LLR-1', BLOCK.monitor));
    expect(ownersOf(q, 'LLR-1').map((b) => b.id)).toEqual([BLOCK.monitor]);
    expect(block(q, BLOCK.monitor).lowLevel).toEqual(block(p, BLOCK.filter).lowLevel);
    expect(why(handOverRequirement(p, 'LLR-9', BLOCK.monitor))).toBe('No block owns LLR-9. There is nothing to hand over.');
  });
  it('mends a list that has one ID twice, as after a Git merge', () => {
    const twice: Project = { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.filter ? { ...b, lowLevel: [{ id: 'LLR-1', title: 'A' }, { id: 'LLR-1', title: 'B' }] } : b)) };
    expect(requirementsToTest(twice, BLOCK.filter)).toEqual([{ id: 'LLR-1', title: 'A' }]);
    expect(block(done(ownRequirement(twice, BLOCK.filter, { id: 'LLR-1', title: 'C' })), BLOCK.filter).lowLevel).toEqual([{ id: 'LLR-1', title: 'C' }]);
    const q = done(handOverRequirement(twice, 'LLR-1', BLOCK.monitor));
    expect([block(q, BLOCK.filter).lowLevel, block(q, BLOCK.monitor).lowLevel]).toEqual([undefined, [{ id: 'LLR-1', title: 'A' }]]);
  });
  it('leaves one owner of two', () => {
    const q = done(handOverRequirement(twoOwners(), 'LLR-1', BLOCK.monitor));
    expect(ownersOf(q, 'LLR-1').map((b) => b.id)).toEqual([BLOCK.monitor]);
  });
});

describe('when a block changes', () => {
  it('keeps its requirements when it is renamed or moved', () => {
    const q = done(moveBlock(done(renameBlock(p, BLOCK.filter, 'filter')), BLOCK.filter, undefined));
    expect(block(q, BLOCK.filter).lowLevel).toBe(block(p, BLOCK.filter).lowLevel);
    expect(block(q, BLOCK.filter).highLevel).toBe(block(p, BLOCK.filter).highLevel);
  });
  it('says before it is removed which requirements lose their block', () => {
    const lost = [
      { id: 'LLR-1', level: 'low', text: 'The low-level requirement LLR-1 loses its owner.' },
      { id: 'HLR-1', level: 'high', text: 'The high-level requirement HLR-1 is allocated to no block any more.' },
    ];
    expect(requirementsLost(p, BLOCK.filter)).toEqual(lost);
    expect(requirementsLost(p, BLOCK.exec)).toEqual(lost);
    expect(requirementsLost(done(allocateRequirement(p, BLOCK.monitor, { id: 'HLR-1' })), BLOCK.filter)).toEqual(lost.slice(0, 1));
    expect(requirementsLost(p, BLOCK.monitor)).toEqual([]);
    expect(done(removeBlock(p, BLOCK.filter)).blocks!.some((b) => b.lowLevel)).toBe(false);
  });
  it('gives the harness the owned requirements of a block', () => {
    const q = done(ownRequirement(p, BLOCK.filter, { id: 'LLR-0' }));
    expect(requirementsToTest(q, BLOCK.filter).map((r) => r.id)).toEqual(['LLR-0', 'LLR-1']);
    expect(requirementsToTest(q, BLOCK.monitor)).toEqual([]);
  });
});

const checks = (x: Project) => judge(analyse(x), blockRequirementRules);
const of = (x: Project, rule: string) => checks(x).findings.filter((f) => f.rule === rule);

describe('block-requirement-owner', () => {
  it('finds nothing where each requirement has one owner', () => {
    expect(of(p, 'block-requirement-owner')).toEqual([]);
    expect(checks(p).passing).toContain('No low-level requirement is owned by two blocks');
  });
  it('gives one error for a requirement with two owners, with a way to each block', () => {
    expect(of(twoOwners(), 'block-requirement-owner')).toMatchObject([{
      id: 'block-requirement-owner:LLR-1', level: 'Error', item: 'LLR-1',
      text: 'The low-level requirement LLR-1 is owned by 2 blocks: exec.nav_filter and exec.monitor. It has one owner. Take it away from all but one.',
      targets: [{ label: 'exec.nav_filter', screen: 'blocks', target: { block: BLOCK.exec, item: BLOCK.filter } }, { label: 'exec.monitor', screen: 'blocks', target: { block: BLOCK.exec, item: BLOCK.monitor } }],
    }]);
  });
  it('does not pass where no block owns anything', () => {
    expect(checks(done(removeRequirement(p, BLOCK.filter, 'low', 'LLR-1'))).passing).toEqual([]);
  });
});

describe('block-requirement-case', () => {
  const also = (id: string, x = p): Project => ({ ...x, blocks: x.blocks!.map((b) => (b.id === BLOCK.monitor ? { ...b, lowLevel: [{ id }] } : b)) });
  it('warns of two blocks that own IDs which differ only in case', () => {
    expect(of(also('llr-1'), 'block-requirement-case')).toMatchObject([{
      level: 'Warning', item: 'LLR-1',
      text: 'exec.nav_filter owns LLR-1 and exec.monitor owns llr-1. These IDs differ only in upper and lower case, and count as two. If they are one requirement, correct the ID and keep one owner.',
    }]);
    expect(of(also('llr-1'), 'block-requirement-owner')).toEqual([]);
  });
  it('says nothing of IDs that differ otherwise, or of one block with both', () => {
    expect(of(also('LLR-2'), 'block-requirement-case')).toEqual([]);
    expect(of(twoOwners(), 'block-requirement-case')).toEqual([]);
    const one = { ...p, blocks: p.blocks!.map((b) => (b.id === BLOCK.filter ? { ...b, lowLevel: [{ id: 'LLR-1' }, { id: 'llr-1' }] } : b)) };
    expect(of(one, 'block-requirement-case')).toEqual([]);
  });
});

describe('setRequirementSettings', () => {
  it('takes the setting away when nothing is left, and gives the same project when nothing differs', () => {
    const bare = { ...p, blockSettings: undefined };
    expect(done(setRequirementSettings(bare, { requirementFiles: [' '], requirementLevels: { by: 'id', high: [], low: [] } }))).toBe(bare);
    const set = done(setRequirementSettings(bare, { requirementFiles: ['a.csv', ' a.csv '] }));
    expect(set.blockSettings).toEqual({ requirementFiles: ['a.csv'] });
    expect('blockSettings' in done(setRequirementSettings(set, {}))).toBe(false);
  });
  it('sets the statuses that mean retired, each once without regard to case, and the reader goes by them', () => {
    const set = done(setRequirementSettings({ ...p, blockSettings: { sourceRoot: 'src' } }, { retiredStatuses: [' Deleted ', 'deleted', '', 'Out of use'] }));
    expect(set.blockSettings).toEqual({ sourceRoot: 'src', retiredStatuses: ['Deleted', 'Out of use'] });
    const list = readRequirements([{ file: 'a.csv', text: 'id,status\nLLR-1,Active\nLLR-2,out of use\n' }], rulesOf(set.blockSettings!));
    expect([list.requirements.map((r) => r.id), list.retired]).toEqual([['LLR-1'], 1]);
  });
});

describe('block-requirement-none', () => {
  it('warns of each block that is not a parent and owns none, and of no other', () => {
    expect(of(p, 'block-requirement-none').map((f) => [f.id, f.level, f.text])).toEqual([
      [`block-requirement-none:${BLOCK.monitor}`, 'Warning', 'Block exec.monitor owns no low-level requirement. Add those that it implements.'],
      [`block-requirement-none:${BLOCK.modes}`, 'Warning', 'Block exec.modes owns no low-level requirement. Add those that it implements.'],
    ]);
  });
  it('warns of a parent without high-level ones inside a parent that has some', () => {
    const inner: Project = { ...p, blocks: [...p.blocks!, { id: 'ICD-BLK-100009', name: 'inner', kind: 'parent', parent: BLOCK.exec, ports: [] }] };
    const about = (x: Project) => of(x, 'block-requirement-none').filter((f) => f.item === 'exec.inner');
    expect(about(inner)).toEqual([]);
    const outer = done(allocateRequirement(inner, BLOCK.exec, { id: 'HLR-2' }));
    expect(about(outer)).toMatchObject([{ text: 'No high-level requirement is allocated to block exec.inner. Block exec around it has some. Allocate those that it serves.' }]);
    expect(about(done(allocateRequirement(outer, 'ICD-BLK-100009', { id: 'HLR-2' })))).toEqual([]);
  });
});

it('says nothing for a project without blocks', () => {
  const report = checks(sampleProject());
  expect([report.findings, report.passing, report.unassessed]).toEqual([[], [], []]);
});
it('is part of the checks of a project', () => {
  expect(runChecks(twoOwners()).findings.map((f) => f.rule)).toEqual(expect.arrayContaining(['block-requirement-owner', 'block-requirement-none']));
});

const listOf = (rows: string, retired: string[] = []) => readRequirements([{ file: 'r.csv', text: `id,title,level,status\n${rows}` }], { level: { by: 'id', high: [], low: [] }, retired });
const list = listOf('HLR-1,Know the altitude,high,\nHLR-2,Warn,high,\nLLR-1,Filter,low,\nLLR-2,Limit,low,');

describe('against the requirement files', () => {
  it('is not assessed without the files, without a requirement in them, and without blocks', () => {
    expect(againstList(p)).toEqual({ assessed: false, missing: 'The requirement files were not read.' });
    expect(againstList(p, listOf(''))).toMatchObject({ assessed: false });
    expect(againstList(sampleProject(), list)).toMatchObject({ assessed: false });
    for (const row of requirementRows(p)) expect([row.listed, row.missing]).toEqual([undefined, undefined]);
  });
  it('gives one finding for each requirement that no block has', () => {
    expect(list.problems).toEqual([]);
    expect(againstList(p, list)).toEqual({ assessed: true, findings: [
      { kind: 'uncovered', id: 'HLR-2', text: 'HLR-2 is high level. It is allocated to no block. Allocate it to each block that serves it.', blocks: [] },
      { kind: 'uncovered', id: 'LLR-2', text: 'LLR-2 is low level. No block owns it. Choose the block that implements it.', blocks: [] },
    ] });
    const q = done(ownRequirement(done(allocateRequirement(p, BLOCK.exec, { id: 'HLR-2' })), BLOCK.modes, { id: 'LLR-2' }));
    expect(againstList(q, list)).toEqual({ assessed: true, findings: [] });
  });
  it('keeps, shows and reports an ID that the files do not have', () => {
    const q = done(ownRequirement(p, BLOCK.monitor, { id: 'LLR-9' }));
    expect(block(q, BLOCK.monitor).lowLevel).toEqual([{ id: 'LLR-9' }]);
    expect(requirementRows(q, list).find((r) => r.id === 'LLR-9')).toMatchObject({ listed: false, owners: [BLOCK.monitor] });
    const found = againstList(q, list);
    expect(found.assessed && found.findings.filter((f) => f.id === 'LLR-9')).toEqual([{ kind: 'unknown', id: 'LLR-9', text: 'LLR-9 is not in the requirement files that were read. Block exec.monitor has it. Correct the ID, or take it away there.', blocks: [BLOCK.monitor] }]);
    const gone = againstList(q, listOf('LLR-1,,low,\nHLR-1,,high,\nLLR-9,,low,Retired', ['retired']));
    expect(gone.assessed && gone.findings[0].text).toMatch(/or it is retired there/);
  });
  it('gives one finding for an ID that differs from that of the files only in case', () => {
    const q = done(ownRequirement(done(removeRequirement(p, BLOCK.filter, 'low', 'LLR-1')), BLOCK.filter, { id: 'llr-1' }));
    expect(againstList(q, listOf('LLR-1,,low,\nHLR-1,,high,'))).toEqual({ assessed: true, findings: [
      { kind: 'unknown', id: 'llr-1', text: 'The requirement files write llr-1 as LLR-1, and upper and lower case count. Correct the ID at block exec.nav_filter.', blocks: [BLOCK.filter] },
    ] });
    // Another block has the right one: that one is fine, and this one still is not.
    const both = done(ownRequirement(q, BLOCK.monitor, { id: 'LLR-1' }));
    const found = againstList(both, listOf('LLR-1,,low,\nHLR-1,,high,'));
    expect(found.assessed && found.findings.map((f) => f.id)).toEqual(['llr-1']);
  });
  it('does not say for certain that an ID is not in the files when a file was not read', () => {
    const partly = readRequirements([{ file: 'r.csv', text: 'id,level\nHLR-1,high' }, { file: 'r.docx', text: '' }], { level: { by: 'id', high: [], low: [] }, retired: [] });
    expect(againstList(p, partly)).toMatchObject({ assessed: true, unsure: expect.any(String), findings: [{ kind: 'unknown', id: 'LLR-1', text: 'LLR-1 is not in the requirement files that were read. Block exec.nav_filter has it. The files have problems, so it may be in a part that was not read. Look at those first.' }] });
  });
  it('gives one finding where the files give another level', () => {
    const found = againstList(p, listOf('HLR-1,,low,\nLLR-1,,high,'));
    expect(found.assessed && found.findings).toEqual([
      { kind: 'level', id: 'HLR-1', text: 'The files say that HLR-1 is low level. It is allocated as high level to block exec.nav_filter. No block owns it. Let a block own it in place of that, or correct the level in the files.', blocks: [BLOCK.filter] },
      { kind: 'level', id: 'LLR-1', text: 'The files say that LLR-1 is high level. Block exec.nav_filter has it as its own low-level requirement. Allocate it in place of that, or correct the level in the files.', blocks: [BLOCK.filter] },
    ]);
  });
  it('wants an owner and an allocation of a requirement that is both', () => {
    const both = readRequirements([{ file: 'r.csv', text: 'id\nLLR-1' }], { level: { by: 'id', high: ['LLR'], low: ['LLR'] }, retired: [] });
    expect(requirementRows(p, both).find((r) => r.id === 'LLR-1')).toMatchObject({ levels: ['high', 'low'], missing: ['allocation'] });
    const q = done(allocateRequirement(p, BLOCK.exec, { id: 'LLR-1' }));
    expect(requirementRows(q, both).find((r) => r.id === 'LLR-1')!.missing).toEqual([]);
  });
  it('never guesses a level', () => {
    const found = againstList(p, listOf('HLR-1,,,\nLLR-1,,,\nX,,,'));
    expect(found.assessed && found.findings).toEqual([{ kind: 'uncovered', id: 'X', text: 'No block has X. The files do not say its level. Give it to a block, or say its level in the files.', blocks: [] }]);
  });
  it('says that it is unsure where the files had problems', () => {
    const twice = listOf('LLR-1,,low,\nLLR-1,,low,\nHLR-1,,high,');
    expect(againstList(p, twice)).toEqual({ assessed: true, findings: [], unsure: 'The requirement files have 1 problem. Some requirements may be missing or read wrongly.' });
    expect(requirementRows(p, twice).map((r) => r.id)).toEqual(['HLR-1', 'LLR-1']);
  });
});

describe('the table', () => {
  it('has one row for each ID of the blocks and of the files, with the blocks', () => {
    expect(requirementRows(p, list)).toMatchObject([
      { id: 'HLR-1', title: 'Know the altitude', url: 'https://example.com/HLR-1', levels: ['high'], owners: [], allocated: [BLOCK.filter], listed: true, missing: [] },
      { id: 'HLR-2', title: 'Warn', owners: [], allocated: [], missing: ['allocation'] },
      { id: 'LLR-1', title: 'Filter', owners: [BLOCK.filter], allocated: [], missing: [] },
      { id: 'LLR-2', missing: ['owner'] },
    ]);
    expect(requirementRows(p).map((r) => [r.id, r.title, r.levels])).toEqual([['HLR-1', 'Know the altitude', []], ['LLR-1', 'Filter the altitude', []]]);
  });
});
