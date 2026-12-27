import { describe, expect, it } from 'vitest';
import { emptyForm, formProblems } from '../src/core/newSignal';
import { blankPort, portProblems, NEW_TYPE, type TypeForm } from '../src/webview/lib/addLru';
import { readType, rowOf } from '../src/webview/components/interfaces/PortTable';
import { sampleProject } from '../src/webview/model/sample';

/* Review point 14: nothing chooses the type of a signal or the protocol of a port for a person. */
describe('a new signal and a new port', () => {
  it('start with no type and no protocol, and say which one is missing', () => {
    expect(formProblems(sampleProject(), { ...emptyForm(), name: 'Probe' })).toEqual({ type: 'Choose the type of the signal.' });
    const port = { ...blankPort([]), id: 'CAN1' };
    expect(port.protocol).toBe('');
    expect(portProblems({ typeId: NEW_TYPE, ports: [port] } as unknown as TypeForm).map((x) => x.text)).toEqual(['CAN1: choose the protocol.']);
    const typed = readType({ id: 'T', name: 'Unit', ports: [] }, [rowOf({ id: 'CAN1', protocol: '' }, false)]);
    expect(typed.problems).toEqual(['Choose the protocol of port CAN1.']);
  });

  it('leave a port that is stored as it is', () => {
    expect(readType({ id: 'T', name: 'Unit', ports: [] }, [rowOf({ id: 'CAN1', protocol: '' }, true)]).problems).toEqual([]);
  });
});
