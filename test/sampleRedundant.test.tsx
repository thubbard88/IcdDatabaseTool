import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { generateHeader } from '../src/webview/lib/codegen';
import { requiredDeliveries } from '../src/webview/lib/deliveries';
import { diff } from '../src/webview/lib/diff';
import { instanceFindings } from '../src/webview/lib/instances/findings';
import { toMessages } from '../src/webview/lib/instances/form';
import type { InstanceDesign } from '../src/webview/lib/instances/types';
import { recordsOf } from '../src/webview/lib/sharedRecords';
import { emptyProject } from '../src/webview/model/empty';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

const instances = (p: Project) => { const { roles: _roles, records: _records, ...rest } = designOf(stored(p)) as unknown as InstanceDesign & { roles?: unknown; records?: unknown }; return { ...rest, ...recordsOf(p) } as InstanceDesign; };

describe('the example with redundant LRUs', () => {
  const p = redundantExample();
  it('has one definition, two interfaces, three instances and six subscriptions', () => {
    const r = recordsOf(p)!;
    expect([r.definitions.length, r.interfaces.length, r.messages.length, r.subscriptions.length, r.realizations.length]).toEqual([1, 2, 3, 6, 3]);
  });
  it('has no findings but the two inputs that are left unused on purpose', () => {
    const found = [...runChecks(p).findings.map((f) => `${f.level}: ${f.item} ${f.text}`), ...instanceFindings(instances(p)).map((f) => `${f.level}: ${f.text}`)];
    expect(found.filter((x) => !x.includes('does not use Air data 2'))).toEqual([]);
    expect(runChecks(p).unassessed).toEqual([]);
    expect(instanceFindings(instances(p)).map((f) => f.text)).toEqual(['FCC-1 does not use Air data 2.', 'FCC-4 does not use Air data 2.']);
  });
  it('delivers each source to its own receivers, with a valid header for every bus', () => {
    const { signals } = requiredDeliveries(p);
    expect(new Set(signals.map((x) => `${x.publishers.join()}>${x.receiver}`))).toEqual(new Set(['ADC-L>FCC-1', 'ADC-L>FCC-2', 'ADC-C>FCC-2', 'ADC-C>FCC-3', 'ADC-R>FCC-3', 'ADC-R>FCC-4']));
    expect(p.buses.map((b) => generateHeader(p, b.name, 'c', 'values').ready)).toEqual([true, true, true]);
  });
  it('reads as its records say, and nothing in it is pending', () => {
    const d = instances(p);
    const { messages, roles, realizations } = toMessages(d);
    const now = stored(p);
    expect({ messages: now.messages, roles: now.roles, realizations: now.realizations }).toEqual({ messages, roles, realizations });
    expect(diff(designOf(stored(p).committed as Project), designOf(stored(p)))).toEqual([]);
  });
  it('is loaded into an empty project as one edit', () => {
    let store!: ReturnType<typeof useProject>;
    const Spy = () => { store = useProject(); return null; };
    window.location.hash = '#/signals';
    render(<ProjectProvider initial={emptyProject()}><Spy /><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Load the example with redundant LRUs' }));
    expect(store.project).toEqual(redundantExample());
    expect(store.edits).toBe(1);
  });
});
