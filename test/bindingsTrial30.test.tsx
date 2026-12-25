// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { named } from '../src/storage/names';
import { bindingEffect, changedNames, variablesAside } from '../src/webview/lib/bindings/follow';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { subscribe } from '../src/webview/lib/designEdits';
import { saveType } from '../src/webview/lib/interfaces';
import {
  checkedText, connectionsOf, leftOpen, LEAVE, newReplacement, replaced, reviewReplacement, TAKE_OFF, withSuggestions, withType, type ReplaceDraft,
} from '../src/webview/lib/replaceLru';
import type { DeviceType, PortType, Project } from '../src/webview/model/types';
import { hardware } from './addSignalFixture';
import { fromFiles, toFiles } from './present';

/* Faults that a trial of 0.0.29 found before its release. */

const can = (id: string): PortType => ({ id, protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [250_000, 500_000] });
const NEXT: DeviceType = { id: 'ICD-LRU-0090', name: 'ADC mark two', ports: [can('X1'), can('X2'), { id: 'OUT-7', protocol: 'ARINC 429', direction: 'Transmit', rates: [100_000] }] };

describe('a variable that Replace LRU sets aside', () => {
  /** ADC-1 reads what CAN-A brings it, with a variable there. */
  function start(withPath: boolean): Project {
    const sending = named(fromFiles(toFiles(saveType(hardware(), NEXT))));
    const reads = sending.realizations.filter((r) => ['CAN-A', 'CAN-B'].includes(r.bus) && !r.example && !sending.roles[r.messageId]?.['ADC-1']).map((r) => ({ messageId: r.messageId, device: 'ADC-1' }));
    const p = subscribe(sending, reads);
    const x = pathsOfLru(p, 'ADC-1').flatMap((v) => v.paths).find((v) => v.port !== undefined && v.bus === 'CAN-A')!;
    const at = withPath ? { frameId: x.frameId, port: x.port } : {};
    return { ...p, mappings: [{ device: 'ADC-1', signalId: x.signalId, subscriptionId: x.subscriptionId, ...at, variable: 'adc429.cas', type: '', requirement: '' }] };
  }
  /** Another LRU in the place of ADC-1, with its CAN-A connection taken off. */
  function draft(p: Project): ReplaceDraft {
    const old = p.devices.find((d) => d.id === 'ADC-1')!;
    const fresh = newReplacement(p, { device: old.uid });
    const s = withSuggestions(p, { ...withType(fresh, NEXT.id), identity: 'new', device: { name: 'ADC-9', title: '' } });
    const to = Object.fromEntries(connectionsOf(p, old).map((c) => [c.key, c.bus === 'CAN-A' ? TAKE_OFF : c.bus === 'CAN-B' ? 'X2' : s.map[c.key] ?? LEAVE]));
    const m = { ...s, map: to };
    const o = { ...m, openOk: leftOpen(p, m) };
    return { ...o, checkedFor: checkedText(p, o) };
  }

  it.each([['with its path', true], ['without a path', false]])('is named in the review and after the edit, %s', (_, withPath) => {
    const p = start(withPath);
    expect(variablesAside(p)).toEqual([]);
    const d = draft(p);
    const q = replaced(p, d);
    expect(q.devices.some((x) => x.id === 'ADC-9')).toBe(true);
    const line = '1 software variable will be set aside: adc429.cas of ADC-9. It is kept.';
    expect(reviewReplacement(p, d).bindings).toContain(line);
    expect(bindingEffect(p, q, true)).toContain('1 software variable was set aside: adc429.cas of ADC-9. It is kept.');
    expect(changedNames(p, q).variables.map((x) => x.record.variable)).toEqual(['adc429.cas']);
  });
});
