import { describe, expect, it } from 'vitest';
import { renderTemplate, tryRender, TemplateError, FILTERS } from '../src/webview/lib/jinja';
import { BUILTIN_TEMPLATES } from '../src/webview/lib/codeTemplates';
import { buildContext, codegenBuses, generateHeader, headerFileName, joinList } from '../src/webview/lib/codegen';
import { sampleProject } from '../src/webview/model/sample';

const r = (t: string, ctx: Record<string, unknown> = {}) => renderTemplate(t, ctx);
const err = (t: string, ctx: Record<string, unknown> = {}) => tryRender(t, ctx).error;

describe('jinja: expressions', () => {
  it('passes plain text through', () => {
    expect(r('hello\nworld')).toBe('hello\nworld');
  });
  it('reads dotted paths', () => {
    expect(r('{{ a.b.c }}-{{x}}', { a: { b: { c: 7 } }, x: 'y' })).toBe('7-y');
  });
  it('reads string and number literals', () => {
    expect(r(`{{ "hi" }} {{ 'yo' }} {{ 42 }} {{ -1.5 }}`)).toBe('hi yo 42 -1.5');
  });
  it('applies filters, chained', () => {
    expect(r('{{ n | upper }} {{ n | lower }} {{ n | snake }} {{ n | snake | upper }}', { n: 'SourceSelect' })).toBe(
      'SOURCESELECT sourceselect source_select SOURCE_SELECT',
    );
    expect(r('{{ xs | length }} {{ s | length }}', { xs: [1, 2, 3], s: 'abcd' })).toBe('3 4');
  });
  it('snake handles separators and digits', () => {
    expect(FILTERS.snake('CAN-A bus')).toBe('can_a_bus');
    expect(FILTERS.snake('label206Word')).toBe('label206_word');
  });
  it('reports an undefined name', () => {
    expect(err('{{ nope }}')).toBe('"nope" is not defined');
    expect(err('{{ a.z }}', { a: {} })).toBe('"a.z" is not defined');
  });
  it('reports an unknown filter', () => {
    expect(err('{{ 1 | title }}')).toBe('This preview has no filter "title"');
  });
  it('reports an expression it cannot read', () => {
    expect(err('{{ a + b }}', { a: 1, b: 2 })).toBe('This preview can’t read "a + b"');
  });
  it('does not reach into the prototype', () => {
    expect(err('{{ a.constructor }}', { a: {} })).toBe('"a.constructor" is not defined');
  });
  it('throws TemplateError from renderTemplate', () => {
    expect(() => r('{{ nope }}')).toThrow(TemplateError);
  });
});

describe('jinja: for', () => {
  it('loops with loop variables', () => {
    const t = '{% for x in xs %}{{ loop.index }}/{{ loop.index0 }}:{{ x }}{% if loop.first %}F{% endif %}{% if loop.last %}L{% endif %};{% endfor %}';
    expect(r(t, { xs: ['a', 'b', 'c'] })).toBe('1/0:aF;2/1:b;3/2:cL;');
  });
  it('renders nothing for an empty list', () => {
    expect(r('[{% for x in xs %}{{ x }}{% endfor %}]', { xs: [] })).toBe('[]');
  });
  it('nests and keeps outer names', () => {
    const t = '{% for m in ms %}{{ m.n }}({% for f in m.fs %}{{ m.n }}.{{ f }}{% if not loop.last %},{% endif %}{% endfor %}){% endfor %}';
    expect(r(t, { ms: [{ n: 'A', fs: [1, 2] }, { n: 'B', fs: [3] }] })).toBe('A(A.1,A.2)B(B.3)');
  });
  it('does not leak the loop variable', () => {
    expect(err('{% for x in xs %}{% endfor %}{{ x }}', { xs: [1] })).toBe('"x" is not defined');
  });
  it('reports a non-list', () => {
    expect(err('{% for x in n %}{% endfor %}', { n: 3 })).toBe('"n" is not a list');
  });
  it('reports a missing endfor', () => {
    expect(err('{% for x in xs %}{{ x }}', { xs: [] })).toBe('Missing endfor');
  });
  it('reports a malformed for', () => {
    expect(err('{% for x xs %}{% endfor %}')).toBe('Can’t read "for x xs"');
  });
});

describe('jinja: if', () => {
  const t = '{% if a %}A{% elif b %}B{% else %}C{% endif %}';
  it('picks the first true arm', () => {
    expect(r(t, { a: 1, b: 1 })).toBe('A');
    expect(r(t, { a: 0, b: 1 })).toBe('B');
    expect(r(t, { a: 0, b: 0 })).toBe('C');
  });
  it('treats an empty list as false', () => {
    expect(r('{% if xs %}y{% else %}n{% endif %}', { xs: [] })).toBe('n');
    expect(r('{% if xs %}y{% else %}n{% endif %}', { xs: [0] })).toBe('y');
  });
  it('supports not, == and !=', () => {
    expect(r('{% if not a %}y{% endif %}', { a: false })).toBe('y');
    expect(r('{% if lang == "cpp" %}C++{% endif %}', { lang: 'cpp' })).toBe('C++');
    expect(r('{% if lang != "cpp" %}C{% endif %}', { lang: 'cpp' })).toBe('');
    expect(r('{% if n == 2 %}two{% endif %}', { n: 2 })).toBe('two');
    expect(r('{% if xs | length == 2 %}two{% endif %}', { xs: [1, 2] })).toBe('two');
  });
  it('renders nothing when no arm matches', () => {
    expect(r('x{% if a %}A{% elif b %}B{% endif %}y', { a: 0, b: 0 })).toBe('xy');
  });
  it('does not evaluate untaken arms', () => {
    expect(r('{% if a %}ok{% else %}{{ missing }}{% endif %}', { a: 1 })).toBe('ok');
  });
  it('reports a missing endif', () => {
    expect(err('{% if a %}x', { a: 1 })).toBe('Missing endif');
  });
  it('rejects elif after else', () => {
    expect(err('{% if a %}{% else %}{% elif b %}{% endif %}', { a: 1, b: 1 })).toBe('This preview doesn’t support "elif" here');
  });
  it('reports an empty condition', () => {
    expect(err('{% if %}x{% endif %}')).toBe('A condition is empty');
  });
});

describe('jinja: tags, comments and whitespace', () => {
  it('drops comments, including multi-line', () => {
    expect(r('a{# note #}b{#\nmore\n#}c')).toBe('abc');
  });
  it('drops block-tag indentation and the newline after', () => {
    const t = 'start\n  {% for x in xs %}\n  - {{ x }}\n  {% endfor %}\nend\n';
    expect(r(t, { xs: [1, 2] })).toBe('start\n  - 1\n  - 2\nend\n');
  });
  it('normalises CRLF', () => {
    expect(r('a\r\n{% if t %}\r\nb\r\n{% endif %}\r\nc', { t: true })).toBe('a\nb\nc');
  });
  it('accepts dash trim markers', () => {
    expect(r('{%- if t -%}y{%- endif -%}', { t: true })).toBe('y');
  });
  it('reports unsupported tags and stray end tags', () => {
    expect(err('{% set x = 1 %}')).toBe('This preview doesn’t support "set" here');
    expect(err('{% endfor %}')).toBe('This preview doesn’t support "endfor" here');
  });
  it('reports an unclosed tag', () => {
    expect(err('a {{ b')).toBe('A tag is not closed');
  });
  it('shows undefined/null values as empty', () => {
    expect(r('[{{ a }}]', { a: null })).toBe('[]');
  });
});

describe('codegen context and default templates', () => {
  const p = sampleProject();
  const buses = codegenBuses(p).map((b) => b.name);

  it('offers buses that carry realizations', () => {
    expect(buses).toEqual(['CAN-A', 'A429-TX3', 'ETH-AV1', 'RS422-M1', 'ANA-SPL', 'ANA-TRIM']);
  });

  for (const bus of ['CAN-A', 'A429-TX3', 'ETH-AV1', 'RS422-M1', 'ANA-SPL', 'ANA-TRIM']) {
    for (const t of BUILTIN_TEMPLATES) {
      for (const mode of ['values', 'raw'] as const) {
        it(`${t.name} renders for ${bus} (${mode})`, () => {
          const { output, error } = tryRender(t.text, { ...buildContext(p, bus, t.lang, mode, { examples: true }) });
          expect(error).toBe('');
          expect(output).toContain(bus);
          expect(output).not.toContain('{{');
          expect(output).not.toContain('{%');
        });
      }
    }
  }

  it('builds CAN-A fields as the design does', () => {
    const ctx = buildContext(p, 'CAN-A', 'c', 'values');
    expect(ctx.bus).toEqual({ name: 'CAN-A', ident: 'CAN_A', namespace: 'can_a' });
    expect(ctx.icd.source).toBe('working copy on baseline 2.3');
    expect(ctx.messages).toHaveLength(1);
    const m = ctx.messages[0];
    expect(m).toMatchObject({ name: 'AirData_Status', icd_id: 'ICD-PHY-0301', id: '0x18F', rate_hz: 50, bytes: 8 });
    expect(m.fields.map((f) => [f.name, f.type, f.note])).toEqual([
      ['calibrated_airspeed', 'float', 'kt, bits 0-15, 0.0625 per count, byte order not recorded'],
      ['baro_altitude', 'float', 'ft, bits 16-31, 1 per count, offset -2000, byte order not recorded'],
      ['mach', 'float', 'bits 32-41, 0.001 per count, byte order not recorded'],
      ['static_air_temp', 'float', 'degC, bits 42-51, 0.25 per count, offset -100, byte order not recorded'],
      ['air_data_valid', 'bool', 'bit 52'],
      ['source_select', 'CAN_A_SourceSelect_t', 'bits 53-54'],
      ['rolling_counter', 'uint8_t', 'bits 60-63'],
    ]);
    expect(ctx.enums).toEqual([{ name: 'SourceSelect', payload: '', values: [{ name: 'ADC1', value: 0 }, { name: 'ADC2', value: 1 }, { name: 'STBY', value: 2 }] }]);
  });

  it('uses std:: types and the bare enum name in C++ raw mode', () => {
    const f = buildContext(p, 'CAN-A', 'cpp', 'raw').messages[0].fields;
    expect(f[0].type).toBe('std::uint16_t');
    expect(f[5].type).toBe('std::uint8_t');
    expect(buildContext(p, 'CAN-A', 'cpp', 'values').messages[0].fields[5].type).toBe('SourceSelect');
  });

  it('applies the layout origin and code overrides (A429)', () => {
    const m = buildContext(p, 'A429-TX3', 'c', 'raw').messages[0];
    expect(m).toMatchObject({ name: 'Label_206', id: '0206', rate_hz: 50, bytes: 4 });
    expect(m.fields.map((f) => [f.name, f.start_bit, f.bit_length, f.type])).toEqual([
      ['sdi', 9, 2, 'uint8_t'],
      ['calibrated_airspeed', 11, 19, 'int32_t'],
      ['ssm', 30, 2, 'uint8_t'],
    ]);
  });

  it('converts byte layouts to bits and expands arrays of code fields', () => {
    const eth = buildContext(p, 'ETH-AV1', 'c', 'values', { examples: true }).messages[0];
    expect(eth).toMatchObject({ icd_id: 'Example layout', id: '0x008E', bytes: 24 });
    expect(eth.fields[0]).toMatchObject({ name: 'sequence', start_bit: 16, bit_length: 16 });
    const ser = buildContext(p, 'RS422-M1', 'c', 'values', { examples: true }).messages[0];
    expect(ser.fields.slice(-2).map((f) => [f.name, f.start_bit, f.bit_length])).toEqual([
      ['air_data_valid', 96, 1],
      ['source_select', 97, 2],
    ]);
    expect(ser.fields[0]).toMatchObject({ start_bit: 32, bit_length: 16 });
  });

  it('says why each frame is left out', () => {
    const of = (bus: string) => generateHeader(p, bus, 'c', 'values').definitions.map((d) => [d.title, d.state, d.notes.join(' ')]);
    expect(of('A429-TX3')).toEqual([
      ['AirData_Status, label 206', 'included', ''],
      ['AirData_Status, label 203', 'omitted', 'No field layout yet.'],
      ['AirData_Status, label 205', 'omitted', 'No field layout yet.'],
      ['AirData_Status, label 213', 'omitted', 'No field layout yet.'],
    ]);
    expect(of('RS422-M1')).toEqual([['AirData_Status', 'omitted', 'Example layout, not part of the design.']]);
  });

  it('names header files', () => {
    expect(headerFileName('CAN-A', 'c')).toBe('icd_can_a.h');
    expect(headerFileName('RS422-M1', 'cpp')).toBe('icd_rs422_m1.hpp');
  });

  it('joins lists', () => {
    expect(joinList([])).toBe('');
    expect(joinList(['a'])).toBe('a');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c');
  });

  it('renders the default C header for CAN-A exactly as the design', () => {
    const out = renderTemplate(BUILTIN_TEMPLATES[0].text, { ...buildContext(p, 'CAN-A', 'c', 'values') });
    expect(out).toBe(`/* CAN-A messages. Generated from working copy on baseline 2.3. Do not edit.
 * Decoded contents, not a wire image: unpack field by field. */
#ifndef ICD_CAN_A_H
#define ICD_CAN_A_H

#include <stdbool.h>
#include <stdint.h>

typedef enum {
    CAN_A_SOURCE_SELECT_ADC1 = 0,
    CAN_A_SOURCE_SELECT_ADC2 = 1,
    CAN_A_SOURCE_SELECT_STBY = 2,
} CAN_A_SourceSelect_t;

/* ICD-PHY-0301, 50 Hz, 8 bytes */
#define CAN_A_AIRDATA_STATUS_ID 0x18Fu

typedef struct {
    float calibrated_airspeed; /* kt, bits 0-15, 0.0625 per count, byte order not recorded */
    float baro_altitude; /* ft, bits 16-31, 1 per count, offset -2000, byte order not recorded */
    float mach; /* bits 32-41, 0.001 per count, byte order not recorded */
    float static_air_temp; /* degC, bits 42-51, 0.25 per count, offset -100, byte order not recorded */
    bool air_data_valid; /* bit 52 */
    CAN_A_SourceSelect_t source_select; /* bits 53-54 */
    uint8_t rolling_counter; /* bits 60-63 */
} CAN_A_AirData_Status_t;

#endif
`);
  });
});
