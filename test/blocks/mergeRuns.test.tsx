import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import * as edit from '../../src/core/blocks/edit';
import { executionChanges } from '../../src/core/blocks/merged';
import { candidateOf, release } from '../../src/core/baselines';
import type { Project, SoftwareBlock } from '../../src/core/model/types';
import { together } from '../../src/core/together';
import { sampleProject } from '../../src/webview/model/sample';
import { ProjectProvider } from '../../src/webview/model/store';
import { AssessmentStep } from '../../src/webview/components/prepareRelease/AssessmentStep';
import { Changes } from '../../src/webview/screens/Changes';
import { folderOf } from '../cliFolder';
import { releasable } from '../releaseFixture';
import { block, type, type Edit } from './edits';
import { BLOCK, TYPE, withBlocks } from './fixture';
import { adds, base, by, clean, inTurn, TASKS } from './mergeRows';

/** Issue #462: "How the program runs", on Changes and in the release check, and how long a large model takes. */

const runs = (e: Edit) => executionChanges(base, e(base)).map((x) => `${x.what}: ${x.text}`);

describe('how the program runs', () => {
  const t = `${BLOCK.modes}-T`;
  it.each<[string, Edit, string[]]>([
    ['a set order', inTurn(by((p) => edit.setOrder(p, TASKS.d, 1)), by((p) => edit.setOrder(p, TASKS.c, 2))), ['order: In tasks, d now runs before c and c now runs before a.']],
    ['a new block', adds({ id: 'ICD-BLK-500000', name: 'log' }), ['order: log is new in tasks. It runs after crate.']],
    ['a block that is gone', by((p) => edit.removeBlock(p, TASKS.c)), ['order: c does not run in tasks any more.']],
    ['a program that came and one that went', inTurn(adds({ id: 'ICD-BLK-500000', name: 'log', parent: undefined }), by((p) => edit.removeBlock(p, TASKS.tasks))), ['order: tasks does not run any more.', 'order: log is a new program.']],
    ['a rate and a start step', block(BLOCK.monitor, (b) => { b.rateHz = 50; b.startStep = 1; }), ['rate: monitor runs at 50 Hz now, before at 25 Hz, and starts at step 1 now, before at step 2.']],
    ['the rate of a parent, said once', by((p) => edit.setRate(p, TASKS.tasks, 20)), ['rate: tasks runs at 20 Hz now, before at 10 Hz.']],
    ['a delay', block(BLOCK.modes, (b) => { b.ports[0].delayed = true; }), ['delay: modes.alarm reads the value of the last step now.']],
    ['a rate change', block(BLOCK.modes, (b) => { b.ports[0].rateChange = true; }), ['rate change: The line to modes.alarm changes the rate now.']],
    ['the first value of a port', block(BLOCK.filter, (b) => { b.ports[1].initial = '5'; }), ['initial value: nav_filter.baro_alt starts with 5 now, before with 0.']],
    ['the first value of a member', type(TYPE.navState, (x) => { x.members![0].initial = '7'; }), ['initial value: nav_filter.nav_state, member NavState.altitude, starts with 7 now, before with 0.']],
    ['the order of transitions', inTurn(block(BLOCK.modes, (b) => { const [x] = b.chart!.transitions; b.chart!.transitions.push({ ...x, id: `${t}200000`, condition: 'alarm', order: 2 }); })), []],
  ])('says %s', (_what, e, said) => expect(runs(e)).toEqual(said));

  it('says which transition is tried first', () => {
    const two = block(BLOCK.modes, (b) => { const [x] = b.chart!.transitions; b.chart!.transitions.push({ ...x, id: `${t}200000`, to: x.from, condition: 'alarm', order: 2 }); })(base);
    const other = block(BLOCK.modes, (b) => { b.chart!.transitions[0].order = 3; })(two);
    expect(executionChanges(two, other)).toEqual([{ parent: BLOCK.exec, what: 'transition order', blocks: [BLOCK.modes], text: 'In modes, the transition modes.Standby to Standby is tried before modes.Standby to Active now.' }]);
  });

  it('says nothing of names, words, places and lines that change no order, and does not throw on wrong data', () => {
    for (const e of [by((p) => edit.renameBlock(p, BLOCK.filter, 'kalman')), by((p) => edit.setBlock(p, TASKS.a, { description: 'x' })), by((p) => edit.setPlaces(p, BLOCK.exec, { [BLOCK.filter]: { x: 1, y: 1 } })), (p: Project) => p]) expect(runs(e)).toEqual([]);
    const broken = inTurn(block(BLOCK.exec, (b) => { b.parent = BLOCK.modes; }), block(BLOCK.modes, (b) => { b.parent = BLOCK.exec; b.ports[1].type = { base: 'ICD-BTY-999999' }; }), type(TYPE.navState, (x) => { x.members![0].type = { base: TYPE.navState }; }))(base);
    // Each struct holds the next one twice, 40 deep: no way through all of them ends.
    const deep = { ...base, blockTypes: [...base.blockTypes!, ...Array.from({ length: 40 }, (_, i) => ({ id: `ICD-BTY-${700000 + i}`, name: `T${i}`, kind: 'struct', members: [1, 2].map((n) => ({ id: `ICD-BTY-${700000 + i}-M10000${n}`, name: `m${n}`, place: n, type: { base: i < 39 ? `ICD-BTY-${700001 + i}` : 'double' } })) }))] } as unknown as Project;
    expect(executionChanges(deep, block(TASKS.a, (b) => { b.ports[0].type = { base: 'ICD-BTY-700000' }; b.ports[0].initial = '1'; })(deep))).toHaveLength(1);
    for (const [a, b] of [[base, broken], [broken, base], [broken, broken]]) expect(Array.isArray(executionChanges(a, b))).toBe(true);
  });
});

describe('on Changes', () => {
  const open = (p: Project) => render(<ProjectProvider initial={p}><Changes /></ProjectProvider>);
  it('is there for a pending change of a block, and only then', () => {
    const { unmount } = open(block(BLOCK.modes, (b) => { b.ports[0].delayed = true; })(base));
    expect(within(screen.getByRole('list', { name: 'How the program runs' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['modes.alarm reads the value of the last step now.']);
    unmount();
    const words = open(by((p) => edit.setBlock(p, TASKS.a, { description: 'x' }))(base));
    expect(screen.getByText('The blocks run as before.')).toBeTruthy();
    words.unmount();
    open({ ...base, signals: base.signals.map((s, i) => (i ? s : { ...s, description: 'x' })) } as Project);
    expect(screen.queryByText('How the program runs')).toBeNull();
  });
  it('shows a long list when asked', () => {
    open(inTurn(...Array.from({ length: 25 }, (_, i) => adds({ id: `ICD-BLK-5000${10 + i}`, name: `n${i}` })))(base));
    const list = screen.getByRole('list', { name: 'How the program runs' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(20);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 25' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(25);
  });
});

describe('in release check', () => {
  const check = async (p: Project) => { const folder = folderOf(p); return { text: (await run(['release', 'check', folder])).stdout, json: JSON.parse((await run(['release', 'check', folder, '--json'])).stdout) }; };
  /** A project that can be released, with the program `tasks`, which has no fault. */
  const first = clean({ ...releasable(), approvals: [], baselines: [], blocks: base.blocks!.filter((b) => b.id.startsWith('ICD-BLK-2')) } as unknown as Project);
  it('compares with the last baseline, though nothing is pending, and says when there is none', async () => {
    const none = await check(first);
    expect(none.text).toContain('How the program runs\n  There is no baseline yet, so there is nothing to compare with.');
    expect(none.json.program).toEqual({ base: null, compared: false, changes: [] });
    const { project, error } = release(first, candidateOf(first), '1.0', 'someone', '2026-05-06T07:08:09Z');
    expect(error).toBeUndefined();
    expect((await check(project)).text).toContain('As in baseline 1.0.');
    const now = clean(block(TASKS.guard, (b) => { b.ports[0].delayed = true; })(project));
    const { text, json } = await check(now);
    expect(text).toContain('How the program runs, compared with baseline 1.0\n  guard.height reads the value of the last step now.');
    expect(json.program).toEqual({ base: '1.0', compared: true, changes: [{ parent: TASKS.tasks, what: 'delay', blocks: [TASKS.guard], text: 'guard.height reads the value of the last step now.' }] });
  });
  it('says nothing of it in a project without blocks', async () => {
    const { text, json } = await check(clean(sampleProject()));
    expect(text).not.toContain('How the program runs');
    expect(json).not.toHaveProperty('program');
  });
});

describe('before a release, in the step with the assessment', () => {
  const step = (p: Project) => render(<ProjectProvider initial={p}><AssessmentStep base={p} against="" /></ProjectProvider>);
  const title = 'How the program runs';
  const only = clean({ ...releasable(), approvals: [], baselines: [], blocks: base.blocks!.filter((b) => b.id.startsWith('ICD-BLK-2')) } as unknown as Project);
  it('compares what is committed with the last baseline, though nothing is pending', () => {
    const none = step(only);
    expect(screen.getByText('There is no baseline yet, so there is nothing to compare with.')).toBeTruthy();
    none.unmount();
    const { project } = release(only, candidateOf(only), '1.0', 'someone', '2026-05-06T07:08:09Z');
    const as = step(project);
    expect(screen.getByText('As in baseline 1.0.')).toBeTruthy();
    as.unmount();
    // What two branches committed, and then a change that is not committed and no part of the release.
    const merged = clean(block(TASKS.guard, (b) => { b.ports[0].delayed = true; })(project));
    step(by((p) => edit.setRate(p, TASKS.tasks, 20))(merged));
    expect(within(screen.getByRole('list', { name: title })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['guard.height reads the value of the last step now.']);
    expect(screen.getByText('Compared with baseline 1.0')).toBeTruthy();
  });
  it('is not there in a project without blocks', () => {
    step(clean(sampleProject()));
    expect(screen.queryByText(title)).toBeNull();
  });
});

describe('2,000 blocks', () => {
  /** 40 parents with 50 blocks each: code blocks in a row, and in each parent ten logic blocks and ten charts. */
  const large = (): Project => {
    const own = withBlocks().blocks as unknown as SoftwareBlock[];
    const blocks: SoftwareBlock[] = [];
    for (let i = 0; i < 40; i++) {
      const copy = (n: number, of: string, name: string): SoftwareBlock => JSON.parse(JSON.stringify(own.find((b) => b.id === of)).replaceAll(of, `ICD-BLK-${300000 + i * 100 + n}`).replaceAll(BLOCK.exec, `ICD-BLK-${300000 + i * 100}`).replace(`"name":"${own.find((b) => b.id === of)!.name}"`, `"name":"${name}"`));
      const parent = copy(0, BLOCK.exec, `program_${i}`);
      parent.ports = [];
      delete parent.lrus;
      blocks.push(parent);
      for (let n = 1; n < 50; n++) {
        const b = copy(n, n < 30 ? BLOCK.filter : n < 40 ? BLOCK.monitor : BLOCK.modes, `block_${n}`);
        for (const x of b.ports) { if (x.direction === 'out') x.name = `${x.name}_${n}`; if (x.direction === 'in') { delete x.from; delete x.delayed; delete x.rateChange; x.optional = true; } }
        if (b.kind === 'code') { delete b.order; if (n > 1) { const x = b.ports[0]; x.type = { base: 'double', unit: 'ft' }; x.from = `ICD-BLK-${300000 + i * 100 + n - 1}-P100002`; } }
        blocks.push(b);
      }
    }
    return clean({ ...withBlocks(), blocks: blocks as unknown as Project['blocks'] });
  };
  it('a save on top of another takes the time that change-sets.md allows, with much room', () => {
    const p = large();
    expect(p.blocks).toHaveLength(2000);
    const [mine, theirs] = [by((q) => edit.setOrder(q, 'ICD-BLK-300005', 3)), by((q) => edit.setBlock(q, 'ICD-BLK-303907', { description: 'x' }))].map((e) => e(p));
    const started = performance.now();
    expect(together(p, mine, theirs)).toHaveProperty('project');
    const took = performance.now() - started;
    if (process.env.TIMES) process.stderr.write(`2,000 blocks: ${Math.round(took)} ms\n`);
    // 2 s is allowed on GitHub. The rest is for a computer that is busy.
    expect(took).toBeLessThan(10_000);
  }, 60_000);
});
