import { describe, expect, it } from 'vitest';
import { attribute, parseDbc } from '../src/webview/lib/dbc/parse';
import { readBytes, writeBytes } from '../src/webview/lib/dbc/text';
import { dbcText, vectors } from './dbcFixture';

describe('what cantools and canmatrix read', () => {
  it.each(Object.keys(vectors))('is what is read here: %s', (name) => {
    const dbc = parseDbc(dbcText(`${name}.dbc`));
    const v = vectors[name];
    expect(dbc.nodes.map((n) => n.name).sort()).toEqual(v.nodes);
    const by = <T extends { name: string }>(a: T, b: T) => (a.name < b.name ? -1 : 1);
    const got = [...dbc.messages].sort((a, b) => a.id - b.id).map((m) => {
      const cycle = attribute(dbc, 'message', m, 'GenMsgCycleTime')?.value;
      return {
        id: m.id, extended: m.extended, name: m.name, bytes: m.bytes, fd: /_FD$/.test(String(attribute(dbc, 'message', m, 'VFrameFormat')?.value ?? '')), senders: m.sender ? [m.sender] : [],
        cycle: cycle ?? 0, comment: m.comment ?? null,
        signals: [...m.signals].sort(by).map((s) => ({
          name: s.name, start: s.start, length: s.length, intel: s.intel, signed: s.signed || !!s.float, float: !!s.float, scale: s.scale, offset: s.offset, min: s.min, max: s.max, unit: s.unit,
          receivers: [...s.receivers].sort(), values: (s.values ?? []).map((x) => [x.value, x.text]).sort((a, b) => Number(a[0]) - Number(b[0])), comment: s.comment ?? null,
        })),
      };
    });
    expect(got).toEqual(v.messages.map((m) => ({ ...m, senders: m.senders.slice(0, 1) })));
  });
});

describe('what is not taken over', () => {
  const text = dbcText('awkward.dbc');
  const lines = text.split('\n');
  const dbc = parseDbc(text);
  const noteAt = (start: string) => {
    const line = lines.findIndex((l) => l.trim().startsWith(start)) + 1;
    expect(line, start).toBeGreaterThan(0);
    return dbc.notes.filter((n) => n.line === line).map((n) => n.what);
  };
  it.each([
    ['BS_: 5', 'Bit timing'], ['BU_:', 'There twice'], ['BO_ 4096', 'Message ID that cannot be sent'], ['SG_ Lost', 'Belongs to a message that is not read'], ['SG_ Broken', 'Not understood'],
    ['BO_ 260 Good_Again', 'There twice'], ['SG_ Other', 'Belongs to a message that is not read'], ['BO_ 3221225472', 'Signals without a message'], ['BO_TX_BU_', 'More than one sender'], ['EV_', 'Environment variable'],
    ['SIG_GROUP_', 'Signal group'], ['CM_ BO_ 999', 'Refers to what the file does not have'], ['CM_ SG_ 260', 'Refers to what the file does not have'], ['BA_ "NotDefined"', 'Attribute that is not defined'],
    ['SG_MUL_VAL_', 'Multiplexing'], ['This line', 'Not understood'],
  ])('is said with its line: %s', (start, what) => expect(noteAt(start)).toContain(what));

  it('does not take the rest of the message with it', () => {
    expect(dbc.messages.find((m) => m.id === 260)).toMatchObject({ name: 'Good', signals: [{ name: 'Rate' }, { name: 'Mode', values: [{ value: 0, text: 'Half' }, { value: 1, text: 'Full' }] }] });
  });
  it('counts lines through a text of several lines, and through Windows line ends', () => {
    const at = (s: string) => parseDbc(s).notes.map((n) => n.line);
    expect(at('BU_: A\nCM_ BU_ A "one\ntwo\nthree";\nnonsense here\n')).toEqual([5]);
    expect(at('BU_: A\r\nCM_ BU_ A "one\r\ntwo";\r\nnonsense\r\nmore of it\r\n')).toEqual([4, 5]);
  });
  it('says so of a file that is something else', () => {
    expect(parseDbc('{\n "signals": []\n}\n')).toMatchObject({ messages: [], notes: [{ line: 1 }, { line: 2 }, { line: 3 }] });
  });
  it('names every line of a statement that cannot be read', () => {
    expect(parseDbc('BU_: A\nCM_ BU_ A 12\n "text"\n ;\nBU_: B\n').notes.map((n) => n.line).sort()).toEqual([2, 3, 4]);
  });
  it('reads names of more than 32 characters from their attribute', () => {
    const long = 'A_name_that_is_longer_than_the_32_characters';
    const got = parseDbc(`BU_: N\nBO_ 1 Short: 8 N\n SG_ S : 0|8@1+ (1,0) [0|0] "" N\nBA_DEF_ BU_ "SystemNodeLongSymbol" STRING ;\nBA_DEF_ BO_ "SystemMessageLongSymbol" STRING ;\nBA_ "SystemMessageLongSymbol" BO_ 1 "${long}";\nBA_ "SystemNodeLongSymbol" BU_ N "${long}_N";\n`);
    expect(got.messages[0]).toMatchObject({ name: long, sender: `${long}_N`, signals: [{ receivers: [`${long}_N`] }] });
    expect(got.notes).toEqual([]);
  });
});

describe('the characters of a file', () => {
  it('are read as UTF-8 where they are that, and else as Windows-1252', () => {
    expect(readBytes(new TextEncoder().encode('20 °C'))).toEqual({ text: '20 °C', encoding: 'UTF-8' });
    expect(readBytes(Uint8Array.from([0x32, 0xb0, 0x43, 0x80]))).toEqual({ text: '2°C€', encoding: 'Windows-1252' });
  });
  it('are written as Windows-1252, and what it does not have is said', () => {
    const { bytes, lost } = writeBytes('5 µA – “Ω”');
    expect(readBytes(bytes)).toEqual({ text: '5 µA – “?”', encoding: 'Windows-1252' });
    expect(lost).toEqual(['Ω']);
  });
});
