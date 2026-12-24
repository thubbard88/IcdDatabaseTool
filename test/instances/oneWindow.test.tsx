import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import { nextDiscreteId } from '../../src/webview/lib/discreteEdit';
import { install, publishOutput } from '../../src/webview/lib/instances/installations';
import { nextId, type NumberedKind } from '../../src/webview/lib/usedIds';
import { useInstances } from '../../src/webview/model/instances';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import { keptDesign } from '../../src/storage/records';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project } from '../../src/webview/model/types';
import { toFiles } from '../present';
import { threeAdcs } from './fixtures';
import { projectOf } from './project';

/** One person works on two Git branches, or in two clones, one after the other in one window. */

const s = threeAdcs();
const base = projectOf(s.d);
const start = () => renderHook(() => ({ store: useProject(), view: useInstances() }), { wrapper: ({ children }: { children: ReactNode }) => <ProjectProvider initial={base}>{children}</ProjectProvider> }).result;

it('two installations made on two branches have no file in common, so Git merges them', () => {
  const output = s.d.interfaces.flatMap((x) => x.revisions).find((r) => r.id === s.interface)!.outputs[0].id;
  const added = (name: string) => {
    const at = start();
    act(() => { expect(at.current.view.run((d, id) => install(d, { name, title: '', typeId: 'ICD-LRU-0500', interfaceRevision: s.interface, diagram: { x: 0, y: 0 } }, id)).problems).toEqual([]); });
    const device = at.current.store.project.devices.find((x) => x.id === name)!.uid!;
    if (!keptDesign(at.current.store.project).messages.some((m) => m.publisher === device)) act(() => { expect(at.current.view.run((d, id) => publishOutput(d, device, output, id)).problems).toEqual([]); });
    return Object.keys(toFiles(at.current.store.project));
  };
  const old = Object.keys(toFiles(base));
  const [one, two] = [added('ADC-S'), added('ADC-T')].map((files) => files.filter((f) => !old.includes(f)));
  expect(one.map((f) => f.split('/')[0])).toEqual(expect.arrayContaining(['devices', 'messages']));
  expect(two).toHaveLength(one.length);
  expect(one.filter((f) => two.includes(f))).toEqual([]);
});

const like = <T extends { id: string }>(list: T[] | undefined, id: string): T[] => [...(list ?? []), { ...list![0], id, name: `New ${id}` }];
const KINDS: [NumberedKind | 'discretes', (p: Project, id: string) => Project][] = [
  ['signals', (p, id) => ({ ...p, signals: like(p.signals, id) })],
  ['messages', (p, id) => ({ ...p, messages: like(p.messages, id) })],
  ['buses', (p, id) => ({ ...p, buses: like(p.buses, id) })],
  ['deviceTypes', (p, id) => ({ ...p, deviceTypes: like(p.deviceTypes, id) })],
  ['devices', (p, id) => ({ ...p, devices: [...p.devices, { ...p.devices[0], id: 'NEW', uid: id, ports: [] }] })],
  ['realizations', (p, id) => ({ ...p, realizations: [...p.realizations, { ...p.realizations[0], id, frames: [] }] })],
  ['discretes', (p, id) => ({ ...p, discreteLinks: [{ ...sampleProject().discreteLinks[0], discretes: like(sampleProject().discreteLinks[0].discretes, id) }] })],
];
it.each(KINDS)('a new ID among the %s is not offered on the other branch, nor after Undo', (kind, add) => {
  const id = (p: Project) => (kind === 'discretes' ? nextDiscreteId(p) : nextId(p, kind));
  const at = start();
  const shown = id(base);
  // The one that was shown is the one that is used.
  act(() => { at.current.store.update((p) => add(p, id(p))); });
  expect(JSON.stringify(at.current.store.project).includes(shown)).toBe(true);
  expect(id(base)).not.toBe(shown);
  act(() => at.current.store.undo());
  expect(id(at.current.store.project)).not.toBe(shown);
});
