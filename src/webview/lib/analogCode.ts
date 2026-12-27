import type { AnalogChannel, AnalogEnd, AnalogReceiverEnd, Project, Signal } from '../../core/model/types';
import { conversionOf, converterProblem, outputLimits, scalingLine, unitOf } from './analog';
import { channelsOf } from './analogPolicy';
import { comment, type CodegenField, type Definition, type StructMode } from './codegen';
import { instanceCodes } from './codeInstances';
import type { CodeLanguage } from './codeTemplates';
import { messageById, signalById } from './routing';

/**
 * What a header template sees of an analog link: one struct for each message,
 * and constants and conversion functions for each converter end. Works in
 * double, because a float cannot hold every code of a converter over 24 bits.
 */

export interface AnalogCodeEnd {
  /** left_surface_sensor_ain */
  name: string;
  icd_id: string;
  device: string;
  /** "A/D input" or "D/A output" */
  kind: string;
  is_input: boolean;
  raw: string;
  bits: number;
  /** Numbers as literals of the header's language. */
  code_min: string;
  code_max: string;
  scale: string;
  offset: string;
  unit: string;
  /** Codes outside which an input is invalid; '' when no threshold is stated. */
  invalid_below: string;
  invalid_above: string;
  /** Condition on `raw`; '' when every value of the type is in range. */
  in_range: string;
  /** Codes an output is held to. */
  limit_min: string;
  limit_max: string;
}

export interface AnalogCodeMessage {
  name: string;
  icd_id: string;
  fields: Pick<CodegenField, 'name' | 'type' | 'note'>[];
  ends: AnalogCodeEnd[];
}

/** [Left Surface Sensor Position] becomes left_surface_sensor_position. */
export const codeName = (c: AnalogChannel, s: Signal | undefined) => c.code?.name ?? (s?.name ?? c.signalId).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();

const real = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

function endOf(c: AnalogChannel, e: AnalogEnd, name: string, input: boolean, s: Signal, lang: CodeLanguage): AnalogCodeEnd {
  const { codes, scale, offset } = conversionOf(c, e)!;
  const signed = codes.min < 0;
  const width = [8, 16, 32].find((w) => codes.bits <= w)!;
  const [typeMin, typeMax] = signed ? [-(2 ** (width - 1)), 2 ** (width - 1) - 1] : [0, 2 ** width - 1];
  // The most negative 32-bit number has no literal of its own in C.
  const int = (n: number) => (n === -(2 ** 31) ? '(-2147483647 - 1)' : n < 0 ? `(${n})` : `${n}${!signed && width === 32 ? 'u' : ''}`);
  const r = e as AnalogReceiverEnd;
  const hold = (n: number) => Math.max(codes.min, Math.min(codes.max, n));
  const below = input && r.invalidBelow !== undefined ? hold(codes.rawCode(r.invalidBelow)) : undefined;
  const above = input && r.invalidAbove !== undefined ? hold(codes.rawCode(r.invalidAbove)) : undefined;
  const [low, high] = [below ?? codes.min, above ?? codes.max];
  const limits = outputLimits(c, codes, s);
  return {
    name, icd_id: comment(c.id), device: comment(e.device), kind: input ? 'A/D input' : 'D/A output', is_input: input,
    raw: `${lang === 'cpp' ? 'std::' : ''}${signed ? 'int' : 'uint'}${width}_t`, bits: codes.bits,
    code_min: int(codes.min), code_max: int(codes.max), scale: real(scale), offset: real(offset), unit: comment(s.unit ?? 'engineering units'),
    invalid_below: below === undefined ? '' : int(below), invalid_above: above === undefined ? '' : int(above),
    in_range: [...(low > typeMin ? [`raw >= ${int(low)}`] : []), ...(high < typeMax ? [`raw <= ${int(high)}`] : [])].join(' && '),
    limit_min: int(limits.min), limit_max: int(limits.max),
  };
}

export function analogCode(p: Project, busName: string, lang: CodeLanguage, mode: StructMode, isName: (s: string) => boolean): { messages: AnalogCodeMessage[]; definitions: Definition[] } {
  const messages: AnalogCodeMessage[] = [];
  const definitions: Definition[] = [];
  const taken = new Map<string, string>();
  /** Name of a struct → the realization it was made for. */
  const structs = new Map<string, string>(lang === 'cpp' ? [['std', 'the C++ library']] : []);
  const codes = instanceCodes(p);
  for (const r of p.realizations.filter((x) => x.bus === busName)) {
    const message = messageById(p, r.messageId)?.name ?? r.messageId;
    const suffix = codes.has(r.messageId) ? `_${codes.get(r.messageId)}` : '';
    const struct = message + suffix;
    const out: AnalogCodeMessage = { name: struct, icd_id: comment(r.id), fields: [], ends: [] };
    for (const c of channelsOf(p, r)) {
      const s = signalById(p, c.signalId);
      const notes: string[] = [];
      const inputs = c.receivers.filter((x) => x.kind === 'converter');
      const ends = [...(c.source.kind === 'converter' ? [{ e: c.source as AnalogEnd, input: false }] : []), ...inputs.map((e) => ({ e: e as AnalogEnd, input: true }))];
      const define = (state: Definition['state']) => definitions.push({ frameId: c.id, realizationId: r.id, messageId: r.messageId, title: `${message}, ${s?.name ?? c.signalId}`, state, example: !!r.example, notes });
      if (r.example) { notes.push('Example layout, not part of the design.'); define('omitted'); continue; }
      // With no converter at either end there is no software and nothing to generate.
      if (!ends.length) continue;
      if (!s) notes.push('Its signal does not exist.');
      if (!scalingLine(c)) notes.push('Its scaling is not stated.');
      for (const { e } of ends) { const why = converterProblem(e); if (why) notes.push(`${e.device}: ${why}.`); }
      if (c.source.clamp && (s?.min === undefined || s.max === undefined)) notes.push('The output is held to the range of the signal, which has none.');
      if (notes.length) { define('omitted'); continue; }

      const base = codeName(c, s);
      const named = ends.map(({ e, input }) => ({ e, input, name: `${base}${input && inputs.length > 1 ? `_${e.device.replace(/[^A-Za-z0-9]+/g, '_').toLowerCase()}` : ''}_${input ? 'ain' : 'aout'}${suffix.toLowerCase()}` }));
      if (!isName(base)) notes.push(`${base || '(blank)'} cannot be used as a name in code.`);
      if (!isName(struct)) notes.push(`${struct} cannot be used as a name in code.`);
      for (const { name } of named) { const by = taken.get(name.toUpperCase()); if (by) notes.push(`${name} is already declared by ${by}.`); }
      named.forEach(({ name }, i) => { if (named.slice(0, i).some((x) => x.name.toUpperCase() === name.toUpperCase())) notes.push(`Two of its converters would be named ${name}.`); });
      const twin = structs.get(struct);
      if (twin && twin !== r.id) notes.push(`${struct} is already declared by ${twin}.`);
      if (notes.length) { define('blocked'); continue; }
      structs.set(struct, r.id);
      for (const { e, input, name } of named) {
        taken.set(name.toUpperCase(), c.id);
        const end = endOf(c, e, name, input, s!, lang);
        out.ends.push(end);
        out.fields.push({ name, type: mode === 'raw' ? end.raw : 'double', note: mode === 'raw' ? `counts of ${end.device}, ${end.scale} ${end.unit} per count` : `${end.unit}, ${unitOf(c)} on the wire, ${end.device}` });
      }
      define('included');
    }
    if (out.ends.length) messages.push(out);
  }
  return { messages, definitions };
}
