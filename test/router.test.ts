import { describe, expect, it } from 'vitest';
import { SCREENS, href, parseHash } from '../src/webview/lib/router';

describe('parseHash', () => {
  it('screen only', () => {
    expect(parseHash('#/routing')).toEqual({ screen: 'routing', param: undefined });
  });
  it('screen and param', () => {
    expect(parseHash('#/messages/ICD-MSG-0142')).toEqual({ screen: 'messages', param: 'ICD-MSG-0142' });
  });
  it('decodes the param', () => {
    expect(parseHash('#/devices/FCC%20A')).toEqual({ screen: 'devices', param: 'FCC A' });
    expect(parseHash('#/signals/a%2Fb')).toEqual({ screen: 'signals', param: 'a/b' });
  });
  it('defaults to messages for empty, bare hash and unknown screens', () => {
    expect(parseHash('')).toEqual({ screen: 'messages', param: undefined });
    expect(parseHash('#')).toEqual({ screen: 'messages', param: undefined });
    expect(parseHash('#/')).toEqual({ screen: 'messages', param: undefined });
    expect(parseHash('#/bogus/x')).toEqual({ screen: 'messages', param: 'x' });
  });
  it('trailing slash gives no param', () => {
    expect(parseHash('#/timing/')).toEqual({ screen: 'timing', param: undefined });
  });
  it('works without the leading #', () => {
    expect(parseHash('/checks')).toEqual({ screen: 'checks', param: undefined });
  });
  it('recognises every screen', () => {
    expect(SCREENS).toHaveLength(15);
    for (const s of SCREENS) expect(parseHash('#/' + s.id).screen).toBe(s.id);
  });
});

describe('href', () => {
  it('builds hashes', () => {
    expect(href('routing')).toBe('#/routing');
    expect(href('messages', 'ICD-MSG-0142')).toBe('#/messages/ICD-MSG-0142');
  });
  it('encodes the param', () => {
    expect(href('devices', 'FCC A')).toBe('#/devices/FCC%20A');
    expect(href('signals', 'a/b')).toBe('#/signals/a%2Fb');
  });
  it('round-trips', () => {
    for (const param of [undefined, 'ICD-SIG-0611', 'a b/c?d#e']) {
      expect(parseHash(href('buses', param))).toEqual({ screen: 'buses', param });
    }
  });
  it('empty param is omitted', () => {
    expect(href('buses', '')).toBe('#/buses');
  });
});
