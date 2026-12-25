// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { recordsBehind } from '../src/storage/records';
import { ConnectionPreview } from '../src/webview/components/bindings/ConnectionPreview';
import { resolve } from '../src/webview/lib/bindings/resolve';
import { pathRows } from '../src/webview/lib/bindings/rows';
import type { Project } from '../src/webview/model/types';
import { ADL, airData, CAS, DESKTOP, FCCA, FCCB, reference } from './bindingsResolverFixture';

afterEach(cleanup);

/** The airspeed and the temperature in a frame each, of one message. */
function twoFrames(): Project {
  const { records: _, ...p } = airData();
  const [r] = p.realizations;
  const [f] = r.frames;
  const q = { ...p, realizations: [{ ...r, frames: [{ ...f, signalIds: [CAS] }, { ...f, id: 'ICD-PHY-0001-F2', address: '0x180', signalIds: ['ICD-SIG-0620'] }] }] } as Project;
  return { ...q, records: recordsBehind(q) };
}

describe('the preview with a second publisher that is off', () => {
  const { records: _, ...p } = airData({ sources: 2 });
  const q = { ...p, realizations: p.realizations.slice(0, 1), messages: p.messages.slice(0, 1), roles: { 'ICD-MSG-0001': { 'ADAHRS-L': 'P', 'ADAHRS-C': 'P', 'FCC-A': 'S' } } } as Project;
  const project = { ...q, records: recordsBehind(q) };
  const show = (device: string, off: string) => {
    const configuration = { id: 'ICD-CFG-9', name: 'Test', default: 'hardware', lrus: { [off]: 'off' } };
    const resolved = resolve(project, { configurations: [configuration] }, configuration.id);
    const row = pathRows(project, device).find((x) => x.signal.id === CAS)!;
    return render(<ConnectionPreview project={project} resolved={resolved} configuration={configuration} row={row} paths={[row]} onPath={() => {}} />);
  };

  it('shows the publisher that was taken', () => {
    const { container } = show('FCC-A', ADL);
    expect(container.querySelector('.bd-node')!.textContent).toBe('Publisher · hardwareADAHRS-C · CAN1');
  });
  it('shows nothing sent by the one that is off', () => {
    show('ADAHRS-L', ADL);
    expect(screen.getByText('Not delivered')).toBeTruthy();
  });
});

describe('the preview of a value', () => {
  const { project, data } = reference(twoFrames());
  const resolved = resolve(project, data, DESKTOP);
  const show = (device: string) => {
    const row = pathRows(project, device).find((x) => x.signal.id === CAS)!;
    return render(<ConnectionPreview project={project} resolved={resolved} configuration={data.configurations![0]} row={row} paths={[row]} onPath={() => {}} />);
  };

  it('has each receiver of the frame of its path, and none for the other frames of the message', () => {
    show('ADAHRS-L');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['FCC-A · CAN1', 'FCC-B · CAN1']);
  });
  it('has one path where one frame brings it', () => {
    show('FCC-A');
    expect(screen.queryByText(/Receiver 1 of/)).toBeNull();
    expect(screen.getByText('CAN-A · ICD-PHY-0001-F1')).toBeTruthy();
  });
  it('is delivered, in the plan itself, by the frame of each value alone', () => {
    const of = (lru: string) => resolved.deliveries.filter((d) => d.lru === lru).map((d) => d.frame);
    expect([of(FCCA), of(FCCB)]).toEqual([['ICD-PHY-0001-F1', 'ICD-PHY-0001-F2'], ['ICD-PHY-0001-F1', 'ICD-PHY-0001-F2']]);
    expect(resolved.frames.filter((f) => f.lru === ADL).map((f) => f.fields.map((x) => x.signal))).toEqual([[CAS], ['ICD-SIG-0620']]);
  });
});
