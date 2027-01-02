import { useMemo, type KeyboardEvent, type ReactNode } from 'react';
import type { Project } from '../../../../core/model/types';
import { parentName } from './describe';
import { chartPicture, kindInside, logicPicture } from './inside';
import { ChartPictureView, LogicPictureView } from './InsidePicture';
import { ComparePicture } from './Picture';
import { changedParents, marksIn, pictureOf, TOP, type Mark } from './versions';

/** The switch between the versions and the diagram of one parent in the one that is chosen (issue 463). */

export interface Shown {
  name: string;
  /** Without it there is nothing to show yet. */
  project?: Project;
  /** Why there is none. */
  why?: string;
}

const NONE = new Map<string, Mark>();

export function Diagrams({ versions, places, shown, onShow, parent, onParent, item, onItem, choose }: {
  /** The first is the one that the others are marked against. Made anew only when a version is another one. */
  versions: Shown[];
  places: Project[];
  shown: number;
  onShow: (version: number) => void;
  parent: string;
  onParent: (parent: string) => void;
  item?: string;
  onItem: (item: string | undefined) => void;
  choose?: ReadonlySet<string>;
}) {
  const there = useMemo(() => versions.flatMap((v) => (v.project ? [v.project] : [])), [versions]);
  const parents = useMemo(() => changedParents(there), [there]);
  const picture = useMemo(() => {
    const kind = parent === TOP ? undefined : kindInside(there, parent);
    return kind === 'chart' ? chartPicture(there, parent, places) : kind === 'logic' ? logicPicture(there, parent, places) : { kind: 'blocks' as const, ...pictureOf(there, parent, places) };
  }, [there, parent, places]);
  /** Of the versions that are there, by the place in `versions`. */
  const at = (i: number) => versions.slice(0, i).filter((v) => v.project).length;
  const marks = useMemo(() => there.map((p, i) => (i ? marksIn(there[0], p, parent) : NONE)), [there, parent]);
  const all = useMemo(() => new Set(marks.flatMap((m) => [...m.keys()])), [marks]);
  const now = versions[shown]?.project ? shown : 0;
  const index = at(now);
  const label = `${versions[now].name}: ${parentName(there, parent)}`;

  const before = index ? 0 : undefined;
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    for (let i = now + step; i >= 0 && i < versions.length; i += step) {
      if (!versions[i].project) continue;
      onShow(i);
      (e.currentTarget.children[i] as HTMLElement).focus();
      return;
    }
  };

  const bar: ReactNode = (
    <label className="cm-parent">Show <select value={parent} onChange={(e) => onParent(e.target.value)}>
      {[...new Set([...parents, parent])].map((id) => <option key={id || 'top'} value={id}>{parentName(there, id)}</option>)}
    </select></label>
  );

  const shared = { marks: marks[index], all, choose, item, label, onSelect: onItem, extra: bar };

  return (
    <div className="cm-view">
      <div className="row cm-versions" role="radiogroup" aria-label="Version shown" onKeyDown={onKeyDown}>
        {versions.map((v, i) => (
          <button key={v.name} type="button" role="radio" aria-checked={i === now} tabIndex={i === now ? 0 : -1} className="btn" disabled={!v.project} title={v.why} onClick={() => onShow(i)}>{v.name}</button>
        ))}
      </div>
      {versions.map((v) => v.why && <p key={v.name} className="muted" style={{ margin: 0, fontSize: 13 }}>{v.name}: {v.why}</p>)}
      {picture.kind === 'chart' ? <ChartPictureView key={parent} drawing={picture.drawing(index, before)} {...shared} />
        : picture.kind === 'logic' ? <LogicPictureView key={parent} drawing={picture.drawing(index, before)} {...shared} />
        // Another parent is another drawing, which is fitted anew. Another version is not: nothing moves.
        : <ComparePicture key={parent || 'top'} drawing={picture.drawing(index, before)} bounds={picture.bounds} {...shared} />}
    </div>
  );
}

/** The first parent in which something differs itself, and not only deeper inside. */
export function firstParent(versions: Project[]): string {
  const parents = changedParents(versions);
  const [first, ...more] = versions;
  return parents.find((parent) => more.some((p) => [...marksIn(first, p, parent).values()].some((m) => m.word !== 'changed inside'))) ?? parents[0] ?? TOP;
}
