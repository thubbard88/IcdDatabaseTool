// @vitest-environment node
import { expect, it } from 'vitest';
import { isSoftware } from '../../src/core/blocks/words';
import { mergeProjects } from '../../src/core/commits';
import { conflictId, diff, same } from '../../src/core/diff';
import type { Project } from '../../src/core/model/types';
import { shownTogether } from '../../src/core/together';
import { asking, differences, effects, questionsOf, resultOf } from '../../src/webview/components/blocks/compare/describe';
import { chartPicture, kindInside, logicPicture } from '../../src/webview/components/blocks/compare/inside';
import { changedParents, pictureOf, TOP } from '../../src/webview/components/blocks/compare/versions';
import { arrived, edit, fresh, resolved, undo } from '../../src/webview/model/workingCopy';
import { wrongIn } from './mergeJudge';
import { dice, edited, randomModel } from './mergePairs';

/** Issue #463, by the reviewer: random pairs, every question answered at random. What a person reads, sees and gets is held against the merge. */

/** Set PAIRS to look at more of them. */
const PAIRS = Number(process.env.PAIRS ?? 250);
const FROM = Number(process.env.FROM ?? 0);
const SIDES = ['local', 'disk'] as const;

/** Everything that one picture draws of a version, by what a mark is put at, with its place and size. */
function drawnIn(versions: Project[], parent: string, places: Project[]): Map<string, string>[] {
  const kind = parent === TOP ? undefined : kindInside(versions, parent);
  const picture = kind === 'chart' ? chartPicture(versions, parent, places) : kind === 'logic' ? logicPicture(versions, parent, places) : pictureOf(versions, parent, places);
  return versions.map((_, i) => {
    const d = picture.drawing(i) as unknown as Record<string, { id: string; x?: number; y?: number; width?: number; height?: number; w?: number; h?: number }[] | undefined>;
    const at = new Map<string, string>();
    for (const x of ['boxes', 'edges', 'states', 'elements'].flatMap((k) => d[k] ?? [])) at.set(x.id, [x.x, x.y, x.width ?? x.w, x.height ?? x.h].join(' '));
    for (const x of d.transitions ?? []) at.set(x.id, '');
    for (const x of d.lines ?? []) at.set(`line ${x.id}`, '');
    return at;
  });
}

it(`${PAIRS} pairs, each question answered at random`, () => {
  const wrong: string[] = [];
  let [questions, errors] = [0, 0];
  for (let seed = FROM; seed < FROM + PAIRS; seed++) {
    const d = dice(seed + 7001);
    const base = randomModel(d);
    const [{ project: mine, did }, { project: stored, did: theirs }] = [edited(base, d, 6), edited(base, d, 6)];
    const say = (what: string, x: unknown) => wrong.push(`#${seed} ${what}: ${JSON.stringify([did, theirs, x])}`);
    const named = (texts: string[]) => { for (const t of texts) if (/ICD-|undefined|\[object|\.\.$|\.\."?\.?$/.test(t)) say('not in words', t); };
    const listed = differences(base, mine);
    named(listed.map((x) => x.text));
    for (const c of diff({ blocks: base.blocks }, { blocks: mine.blocks })) {
      const ids = c.path.filter((x) => x.startsWith('ICD-'));
      if (!listed.some((x) => ids.some((id) => x.item === id || x.parent === id || x.item.startsWith(`${ids.at(-1)}.`)))) say('a difference that is not listed', c);
    }
    if (new Set(listed.map((x) => x.key)).size !== listed.length) say('two differences with one key', listed);

    const all = shownTogether(base, mine, stored).conflicts;
    const software = all.filter(isSoftware);
    if (!software.length) continue;
    const versions = [base, mine, stored];
    const places = [stored, mine, base];
    const asked = questionsOf(base, mine, stored, software);
    questions += asked.length;
    if (!same(asked.map((q) => q.id).sort(), software.map(conflictId).sort()) || new Set(asked.map((q) => q.key)).size !== asked.length) say('not each conflict once', asked.map((q) => q.id));
    const choices: Record<string, 'local' | 'disk'> = Object.fromEntries(all.filter((c) => !isSoftware(c)).map((c) => [conflictId(c), d.pick(SIDES)]));
    for (const q of asked) {
      const does = effects(base, mine, stored, q, choices);
      named([q.title, ...q.mine, ...q.theirs, ...does.both, ...SIDES.flatMap((s) => [...does[s].wrong, ...does[s].so])]);
      if (!does.local.so.length || !does.disk.so.length || does.local.so.some((t) => does.disk.so.includes(t))) say('not what the answers differ in', [q.title, does]);
      // What becomes wrong, by a judge that knows nothing of this view.
      const [a, b] = SIDES.map((s) => wrongIn(mergeProjects(base, mine, stored, { ...choices, [q.id]: s }).merged));
      const only = (x: typeof a, y: typeof a) => [...x].filter((f) => !new Set(y).has(f));
      for (const [s, found] of [['local', only(a, b)], ['disk', only(b, a)]] as const) { errors += found.length; if (found.length && !does[s].wrong.length) say(`an error that "${s}" does not say`, [q.title, found, does]); }
      // It is seen where it is asked, and a question about a line at that line.
      const marks = [...asking([mine, stored, base], [q], q.parent)];
      const seen = drawnIn(versions, q.parent, places);
      if (q.blocks.length && !marks.some((m) => seen.some((x) => x.has(m)))) say('not on the diagram', [q.title, q.parent, marks]);
      if (/\/ports\/[^/]+\/from$/.test(q.id) && !marks.some((m) => m.startsWith('line '))) say('not at its line', [q.title, q.parent, marks]);
      choices[q.id] = d.pick(SIDES);
      if (!same(shownTogether(base, mine, stored, choices).conflicts.map(conflictId), all.map(conflictId))) say('an answer that changes what is asked', q.id);
    }

    const result = resultOf(base, mine, stored, choices);
    named([...result.runs, ...result.wrong]);
    if (!same(result.merged, mergeProjects(base, mine, stored, choices).merged)) say('not the merge', choices);
    const start = edit(fresh(base, { session: 1, base: 'r1' }), () => mine, {});
    if (!('state' in start)) { say('the edits were refused', start); continue; }
    const waits = arrived(start.state, { disk: stored, revision: 'r2' }, {}).state;
    const used = resolved(waits, choices)?.state;
    if (!used || !same([used.working.blocks, used.working.blockTypes], [result.merged.blocks, result.merged.blockTypes])) { say('"Use this" gives another result', choices); continue; }
    const back = undo(used, {});
    if (!back || 'refused' in back || back.state.working !== waits.working || back.state.conflict !== waits.conflict) say('Undo does not bring the questions back', choices);

    // One place for each thing in all versions, and the result moves nothing when it comes.
    const whole = [...versions, result.merged];
    for (const parent of changedParents(whole)) {
      const at = new Map<string, string>();
      for (const drawn of [...drawnIn(whole, parent, places), ...drawnIn(versions, parent, places)]) for (const [id, place] of drawn) {
        if ((at.get(id) ?? place) !== place) say('two places', [parent, id, at.get(id), place]);
        at.set(id, place);
      }
    }
  }
  if (process.env.PAIRS) process.stderr.write(`${questions} questions, ${errors} errors by an answer\n`);
  expect(wrong).toEqual([]);
  expect(questions).toBeGreaterThan(PAIRS / 10);
  expect(errors).toBeGreaterThan(PAIRS / 100);
}, 600_000);
