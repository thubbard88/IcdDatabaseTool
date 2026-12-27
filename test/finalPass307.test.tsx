// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Why } from '../src/webview/components/installed/Why';
import { isResolved, resolvedFor } from '../src/webview/lib/bindings/resolved';
import { messageReferences } from '../src/webview/lib/editMessage';
import { endToEnd } from '../src/webview/lib/endToEnd';
import { sampleProject } from '../src/webview/model/sample';
import { signalTrace } from '../src/webview/lib/signalCatalogue';
import type { Project } from '../src/webview/model/types';

/** The pass at the end of issue 307: what sends a person somewhere sends them to a place that can do it. */
afterEach(cleanup);

describe('a link to where something is changed', () => {
  it('goes to Analog I/O for the ports of an analog link, and to Connections for those of a bus', () => {
    const p = sampleProject();
    const analog = p.buses.find((b) => b.protocol === 'Analog')!.name;
    const bus = p.buses.find((b) => b.protocol === 'CAN')!.name;
    const href = (on: string) => {
      render(<Why project={p} reasons={[{ kind: 'connection', text: 'Not connected.', at: { screen: 'buses', param: on } }]} what="it" back={{ label: 'Receives' }} />);
      const to = screen.getByRole('link', { name: 'Connect ports: it' }).getAttribute('href');
      cleanup();
      return to;
    };
    expect(href(analog)).toBe(`#/analog/${analog}`);
    expect(href(bus)).toBe(`#/buses/${bus}`);
  });

  it('takes a receiver of a message off on Receives, and a publisher on Routing', () => {
    const p = sampleProject();
    const refs = messageReferences(p, 'ICD-MSG-0142');
    expect(refs.find((r) => r.text === 'EICAS is a receiver of it')).toMatchObject({ screen: 'devices', param: 'EICAS', target: { show: 'receives' } });
    expect(refs.find((r) => r.text === 'ADC-1 publishes it')).toMatchObject({ screen: 'routing', param: 'ICD-MSG-0142' });
  });

  it('sends a signal without a receiver to Installed LRUs, and one without a publisher to Routing', () => {
    const p = sampleProject();
    const message = p.messages.find((m) => m.id === 'ICD-MSG-0142')!;
    const fix = (q: Project) => endToEnd(q, signalTrace(q, message.signalIds[0])!).find((s) => s.key === 'logical')!.fix;
    const only = (role: 'P' | 'S') => ({ ...p, roles: { ...p.roles, [message.id]: Object.fromEntries(Object.entries(p.roles[message.id]).filter(([, r]) => r === role)) } });
    expect(fix(only('P'))).toEqual({ screen: 'devices', label: 'Open Installed LRUs' });
    expect(fix(only('S'))).toEqual({ screen: 'routing', label: 'Open Routing' });
  });
});

describe('the result of the resolver', () => {
  it('is kept once for a version of the project, for Signal bindings and End to end', () => {
    const p = sampleProject();
    expect(isResolved(p, 'any')).toBe(false);
    const found = resolvedFor(p, 'any');
    expect(isResolved(p, 'any')).toBe(true);
    expect(resolvedFor(p, 'any')).toBe(found);
    expect(isResolved({ ...p }, 'any')).toBe(false);
  });
});
