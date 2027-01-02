// @vitest-environment node
import { sep } from 'node:path';
import { expect, it, vi } from 'vitest';
import { block } from '../blocks/edits';
import { BLOCK } from '../blocks/fixture';
import { base } from '../blocks/mergeRows';
import { jsonRepository } from '../present';
import { utimesSync, readdirSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFolder } from '../folder';
import { clone, merge, type Edit } from './clone';

/** Issue #464. Stops the command at every step that changes something on the disk, as in test/interrupted.test.ts. The folder is then as Git left it, or complete. */

const killer = vi.hoisted(() => ({ folder: '', left: Infinity, steps: 0, dead: false }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const step = async <T,>(path: string, work: () => Promise<T>, half?: () => Promise<unknown>): Promise<T> => {
    if (!killer.folder || !(path === killer.folder || path.startsWith(killer.folder + sep))) return work();
    if (!killer.dead) {
      killer.steps += 1;
      if (killer.left-- > 0) return work();
      killer.dead = true;
      await half?.();
    }
    throw new Error('killed');
  };
  return {
    ...fs,
    open: (file: string, flags: string) => step(file, async () => {
      const h = await fs.open(file, flags);
      return { writeFile: (text: string) => step(file, () => h.writeFile(text), () => h.writeFile(text.slice(0, text.length / 2))), sync: async () => {}, close: () => h.close() };
    }),
    writeFile: (file: string, text: string, options: object) => step(file, () => fs.writeFile(file, text, options)),
    rename: (a: string, b: string) => step(a, () => fs.rename(a, b)),
    link: (a: string, b: string) => step(a, () => fs.link(a, b)),
    rm: (file: string, options: object) => step(file, () => fs.rm(file, options)),
    mkdir: (file: string, options: object) => step(file, () => fs.mkdir(file, options)),
    rmdir: (file: string) => step(file, () => fs.rmdir(file)),
  };
});
vi.setConfig({ testTimeout: 300_000 });

// Git stops in project.json too, without which a folder is none of the workbench's.
const ann: Edit = (p) => ({ ...block(BLOCK.monitor, (b) => { b.ports[0].description = 'Ann says so.'; })(p), nextRelease: '8.8', signals: p.signals.map((s, i) => (i === 1 ? { ...s, description: 'Ann wrote this' } : s)) });
const ben: Edit = (p) => ({ ...block(BLOCK.monitor, (b) => { b.ports[0].name = 'watch'; })(p), nextRelease: '9.9', signals: p.signals.map((s, i) => (i === 1 ? { ...s, name: 'By Ben' } : s)) });

it('leaves the folder as Git left it, or complete, wherever it is cut off', async () => {
  const c = await clone(base);
  expect(await c.branches(ann, ben)).toBe(true);
  expect(readFileSync(join(c.icd, 'project.json'), 'utf8')).toContain('<<<<<<<');
  const alive = (left = Infinity) => Object.assign(killer, { folder: c.icd, left, steps: 0, dead: false });
  const files = () => c.files();
  const left = files();
  const start = () => { writeFolder(c.icd, left); };
  alive();
  expect(await merge(c.icd, '--choose', '1=mine')).toMatchObject({ code: 0 });
  const [steps, whole] = [killer.steps, files()];
  expect(whole).not.toEqual(left);
  const ends = { left: 0, whole: 0 };
  for (let n = 0; n < steps; n++) {
    start();
    alive(n);
    await merge(c.icd, '--choose', '1=mine').catch(() => {});
    expect(killer.dead).toBe(true);
    const noted = existsSync(join(c.icd, '.icd-journal.json'));
    alive();
    // The lock of a program that is gone is taken over after a while.
    for (const x of readdirSync(c.icd)) if (x.startsWith('.icd-lock')) utimesSync(join(c.icd, x), 1, 1);
    if (noted) { const got = await jsonRepository(c.icd, { settleMs: 1 }).load(); expect(got?.project.nextRelease).toBe('9.9'); }
    const now = files();
    const which = JSON.stringify(now) === JSON.stringify(whole) ? 'whole' : 'left';
    if (which === 'left') expect(now, `step ${n}`).toEqual(left);
    if (noted) expect(which, `step ${n}`).toBe('whole');
    ends[which] += 1;
    // And the command can be run again, whichever it was.
    expect(await merge(c.icd, '--choose', '1=mine'), `step ${n}`).toMatchObject({ code: 0, written: which === 'left' });
    expect(files()).toEqual(whole);
  }
  expect(ends.left).toBeGreaterThan(0);
  expect(ends.whole).toBeGreaterThan(0);
});
