import type { Bus, CodeField, Layout, LayoutField, Project, Realization, Signal } from '../model/types';
import type { CodeLanguage } from './codeTemplates';

/**
 * Builds the context a header template sees, from the realizations of one bus
 * that have a layout and a code section. Fields without a `code` entry are left
 * out and reported in the skipped note.
 */

export type StructMode = 'values' | 'raw';

export interface CodegenField {
  name: string;
  type: string;
  unit: string;
  start_bit: number;
  bit_length: number;
  scale: number;
  offset: number;
  note: string;
}

export interface CodegenMessage {
  name: string;
  icd_id: string;
  id: string;
  rate_hz: number;
  bytes: number;
  fields: CodegenField[];
}

export interface CodegenEnum {
  name: string;
  values: { name: string; value: number }[];
}

export interface CodegenContext {
  icd: { source: string };
  bus: { name: string; ident: string };
  language: CodeLanguage;
  enums: CodegenEnum[];
  messages: CodegenMessage[];
}

const INTS: Record<string, string> = {
  u8: 'uint8_t', u16: 'uint16_t', u32: 'uint32_t', u64: 'uint64_t',
  i8: 'int8_t', i16: 'int16_t', i32: 'int32_t', i64: 'int64_t',
};
const PRIMITIVE = new Set(['float', 'double', 'bool', ...Object.keys(INTS)]);

/** Identifier for code: CAN-A becomes CAN_A. */
export const busIdent = (name: string) => name.replace(/[^A-Za-z0-9_]/g, '_');

export const headerFileName = (busName: string, lang: CodeLanguage) =>
  'icd_' + busIdent(busName).toLowerCase() + (lang === 'c' ? '.h' : '.hpp');

/** Buses that carry at least one realization, in project order. */
export function codegenBuses(project: Project): Bus[] {
  return project.buses.filter((b) => project.realizations.some((r) => r.bus === b.name));
}

const usable = (r: Realization): r is Realization & { layout: Layout; code: NonNullable<Realization['code']> } =>
  !!r.layout && !!r.code;

const codeFields = (f: LayoutField): CodeField[] => (f.code === undefined ? [] : Array.isArray(f.code) ? f.code : [f.code]);

const squash = (name: string) => name.replace(/[^A-Za-z0-9]/g, '').toLowerCase();

/** The catalogue signal whose enumeration a field type names. */
function enumSignal(project: Project, type: string, field: LayoutField): Signal | undefined {
  const bySignal = project.signals.find((s) => s.id === field.signalId && s.enumValues?.length && squash(s.name) === squash(type));
  return bySignal ?? project.signals.find((s) => s.enumValues?.length && !s.retiredBy && squash(s.name) === squash(type));
}

/** "A", "A and B", "A, B and C". */
export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

export function buildContext(project: Project, busName: string, lang: CodeLanguage, mode: StructMode): CodegenContext {
  const cpp = lang === 'cpp';
  const ident = busIdent(busName);
  const enums = new Map<string, CodegenEnum>();

  const typeName = (t: string, f: LayoutField): string => {
    if (INTS[t]) return (cpp ? 'std::' : '') + INTS[t];
    if (PRIMITIVE.has(t)) return t;
    if (!enums.has(t)) {
      const sig = enumSignal(project, t, f);
      if (sig) enums.set(t, { name: t, values: sig.enumValues!.filter((v) => !v.reserved).map((v) => ({ name: v.name, value: v.value })) });
    }
    return enums.has(t) && !cpp ? ident + '_' + t + '_t' : t;
  };

  const messages: CodegenMessage[] = project.realizations
    .filter((r) => r.bus === busName)
    .filter(usable)
    .map((r) => {
      const msg = project.messages.find((m) => m.id === r.messageId);
      const layout = r.layout;
      const unitBits = layout.unit === 'byte' ? 8 : 1;
      const frame = r.frames.find((fr) => layout.frame !== undefined && fr.label === layout.frame) ?? r.frames[0];
      const fields = layout.fields.flatMap((lf) =>
        codeFields(lf).map((cf): CodegenField => {
          const s = (cf.startBit ?? lf.start * unitBits) + layout.origin;
          const len = cf.bitLength ?? lf.len * unitBits;
          const e = s + len - 1;
          const scale = cf.scale ?? 1;
          const offset = cf.offset ?? 0;
          const unit = cf.unit ?? '';
          const note = [unit, s === e ? 'bit ' + s : 'bits ' + s + '-' + e, scale !== 1 || offset !== 0 ? scale + ' per count' : '', offset ? 'offset ' + offset : '']
            .filter((x) => x)
            .join(', ');
          // Resolve the value type even for raw structs, so its enum is still declared.
          const valueType = typeName(cf.value, lf);
          const type = mode === 'raw' ? typeName(cf.raw, lf) : valueType;
          return { name: cf.name, unit, start_bit: s, bit_length: len, scale, offset, type, note };
        }),
      );
      return {
        name: r.code.name ?? msg?.name ?? r.messageId,
        icd_id: r.code.icdId ?? r.id,
        id: r.code.id,
        rate_hz: frame?.rateHz ?? 0,
        bytes: r.code.bytes,
        fields,
      };
    });

  return {
    icd: { source: 'working copy on baseline ' + project.baseline },
    bus: { name: busName, ident },
    language: lang,
    enums: [...enums.values()],
    messages,
  };
}

/** What the header leaves out for this bus, as one or more sentences. Empty when nothing. */
export function skippedNote(project: Project, busName: string): string {
  const rs = project.realizations.filter((r) => r.bus === busName);
  const real = rs.filter((r) => !r.example);
  const sentences: string[] = [];
  const usesExample = rs.some((r) => r.example && usable(r));
  if (usesExample) sentences.push('Uses the example layout from Messages.');
  const lead = () => (sentences.length ? '' : 'Skipped: ');
  const msgName = (r: Realization) => project.messages.find((m) => m.id === r.messageId)?.name ?? r.messageId;

  const noLayout = rs.filter((r) => !usable(r)).map(msgName);
  if (noLayout.length) sentences.push(lead() + joinList(noLayout) + (noLayout.length === 1 ? ' has' : ' have') + ' no field layout yet.');

  for (const r of rs.filter(usable)) {
    if (r.layout.frame === undefined) continue;
    const labels = r.frames.map((f) => f.label).filter((l): l is string => !!l && l !== r.layout.frame);
    if (labels.length) sentences.push(lead() + (labels.length === 1 ? 'label ' : 'labels ') + joinList(labels) + (labels.length === 1 ? ' has' : ' have') + ' no bit layout yet.');
  }
  if (!real.length) sentences.push('No messages are assigned to this link yet.');

  for (const r of rs.filter(usable)) {
    const bare = r.layout.fields.filter((f) => !codeFields(f).length).map((f) => f.name);
    if (bare.length) sentences.push('Not in ' + (r.code.name ?? msgName(r)) + ', no code entry: ' + joinList(bare) + '.');
  }
  return sentences.join(' ');
}
