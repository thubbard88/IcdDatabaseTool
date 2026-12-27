import type { Project, Signal } from '../../core/model/types';
import { enumEntries, sameNamedEnum } from './codeEnums';
import { recordsOf, type CodeRecords } from './codeInstances';
import { busIdent, comment, frameCodeName, headerWithParts, type CodegenEnum, type CodegenMessage, type CodegenOptions, type Definition, type HeaderPart, type StructMode } from './codegen';
import type { CodeLanguage } from './codeTemplates';
import type { DefinitionRevision, Encoding, EncodingFrame, MessageDefinition } from './instances/types';
import { setHere } from './instances/values';
import { withBusTypes } from '../../core/protocols';

/**
 * Payload structs that installations share: one header for each definition revision and encoding, with what is the same
 * wherever it is sent. The headers of the buses include it, and add the address, the rate and the names of each
 * installation. Names are made of permanent IDs, so they do not depend on what else is in the project.
 */

export interface PayloadHeader {
  file: string;
  context: {
    icd: { source: string };
    title: string;
    guard: string;
    includes: string[];
    enums: CodegenEnum[];
    messages: CodegenMessage[];
  };
  definitions: Definition[];
  problems: string[];
  ready: boolean;
}

export interface SharedPayloads {
  headers: PayloadHeader[];
  /** The enumerations of all of them, which several can use. */
  types?: PayloadHeader;
  /** Frame of an installation → the struct it uses and the file that has it. */
  frames: Map<string, { struct: string; file: string; enums: Signal[] }>;
}

interface Place { definition: MessageDefinition; revision: DefinitionRevision; encoding: Encoding; frame: EncodingFrame }

/** ICD-SIG-0417 becomes 0417. */
const numberOf = (id: string) => busIdent(id.replace(/^ICD-[A-Z]+-/, ''));
const partOf = (id: string, owner: string) => busIdent(id.startsWith(`${owner}-`) ? id.slice(owner.length + 1) : id);

/** The frames that can use a shared struct: of a definition with an interface or several instances, and without a layout of their own. */
function places(d: CodeRecords): Map<string, Place> {
  const named = new Set(d.interfaces.flatMap((x) => x.revisions).flatMap((r) => [...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)]));
  const byRevision = new Map(d.messages.map((m) => [m.id, m.definition]));
  const out = new Map<string, Place>();
  for (const definition of d.definitions) {
    const own = new Set(definition.revisions.map((r) => r.id));
    const instances = d.messages.filter((m) => own.has(m.definition)).length;
    if (instances < 2 && !definition.revisions.some((r) => named.has(r.id))) continue;
    for (const r of d.realizations) {
      const revision = definition.revisions.find((x) => x.id === byRevision.get(r.messageId));
      const encoding = revision?.encodings.find((e) => e.id === r.encodingId);
      if (!revision || !encoding || r.example) continue;
      for (const f of r.frames) {
        const frame = encoding.frames.find((x) => x.id === f.of);
        if (frame && !setHere(f).includes('layout')) out.set(f.id, { definition, revision, encoding, frame });
      }
    }
  }
  return out;
}

/** The buses on which shared structs can be used. */
export function payloadBuses(p: Project): Set<string> {
  const records = recordsOf(p);
  const at = records ? places(records) : new Map<string, Place>();
  return new Set(p.realizations.filter((r) => r.frames.some((f) => at.has(f.id))).map((r) => r.bus));
}

/** What the shared enumeration of a signal is called. */
export const payloadEnum = (s: Signal) => `${s.name.replace(/[^A-Za-z0-9]/g, '')}_${numberOf(s.id)}`;
const enumType = (s: Signal, lang: CodeLanguage) => payloadEnum(s) + (lang === 'c' ? '_t' : '');

export const sharedPayloads = (p: Project, lang: CodeLanguage, mode: StructMode, options: Pick<CodegenOptions, 'source'> = {}): SharedPayloads =>
  withBusTypes(p.busTypes, () => {
    const records = recordsOf(p);
    const at = records ? places(records) : new Map<string, Place>();
    const out: SharedPayloads = { headers: [], frames: new Map() };
    if (!at.size) return out;

    const source = { source: options.source === undefined ? `working copy on baseline ${p.baseline}` : comment(options.source) };
    const extension = lang === 'c' ? '.h' : '.hpp';
    const typesFile = `payload_types${extension}`;
    const made = new Map<string, HeaderPart>();
    const said = new Map<string, Definition>();
    for (const bus of payloadBuses(p)) {
      const h = headerWithParts(p, bus, lang, mode, options);
      h.parts.forEach((x) => made.set(x.frameId, x));
      h.header.definitions.forEach((x) => said.set(x.frameId, x));
    }

    const groups = new Map<string, { place: Place; users: [string, Place][] }>();
    for (const [id, place] of at) {
      const key = `${place.revision.id} ${place.encoding.id}`;
      const group = groups.get(key) ?? { place, users: [] };
      groups.set(key, group);
      group.users.push([id, place]);
    }
    const signals = new Map<string, Signal>();
    for (const { place: { definition, revision, encoding }, users } of groups.values()) {
      const end = [numberOf(definition.id), partOf(revision.id, definition.id), partOf(encoding.id, definition.id)].join('_');
      const file = `payload_${busIdent(revision.name)}_${end}`.toLowerCase();
      const messages: CodegenMessage[] = [];
      const definitions: Definition[] = [];
      const problems: string[] = [];
      const used = new Map<string, Signal>();
      for (const frame of encoding.frames) {
        const mine = users.filter(([, x]) => x.frame === frame).map(([id]) => id);
        const known = mine.flatMap((id) => said.get(id) ?? []);
        const good = known.find((x) => x.state === 'included');
        definitions.push(...(good ? [good] : known));
        const model = made.get(good?.frameId ?? known.find((x) => x.state === 'draft')?.frameId ?? '');
        if (!model) { if (!known.length) problems.push(`No installation uses ${frame.id} as it is defined.`); continue; }
        const struct = `${frameCodeName({ frames: encoding.frames }, frame, revision.name)}_${end}`;
        if (messages.some((m) => m.name === struct)) { problems.push(`Two frames would be named ${struct}.`); continue; }
        const fieldsOf = (x: HeaderPart) => x.message.fields.map((f) => { const s = x.enums.get(f.type); return s ? { ...f, type: enumType(s, lang) } : f; });
        const fields = fieldsOf(model);
        const text = JSON.stringify([model.message.bytes, fields]);
        messages.push({ ...model.message, name: struct, icd_id: comment(frame.id), id: '', rate_hz: frame.rateHz, fields });
        model.enums.forEach((s) => used.set(s.id, s));
        // On another kind of bus the same layout can have another byte order, which the comments state.
        for (const id of mine) {
          const x = made.get(id);
          if (x && JSON.stringify([x.message.bytes, fieldsOf(x)]) === text) out.frames.set(id, { struct, file: file + extension, enums: [...model.enums.values()] });
        }
      }
      if (!messages.length) continue;
      used.forEach((s) => signals.set(s.id, s));
      out.headers.push({
        file: file + extension, definitions, problems, ready: !problems.length && definitions.every((x) => x.state === 'included'),
        context: { icd: source, title: comment(`${revision.name} ${revision.label} (${revision.id}), encoding ${encoding.name ?? encoding.id}`), guard: `${file.toUpperCase()}_H`, includes: used.size ? [typesFile] : [], enums: [], messages },
      });
    }
    if (signals.size) {
      const all = [...signals.values()];
      out.types = {
        file: typesFile, definitions: [], problems: [], ready: true,
        context: { icd: source, title: 'Enumerations of the shared payloads', guard: 'PAYLOAD_TYPES_H', includes: [], enums: all.map((s) => {
            // Every signal keeps the name of its own, but one type: what is on a bus under one name has to fit all of them.
            const first = all.find((x) => sameNamedEnum(x, s))!;
            return { name: payloadEnum(s), values: enumEntries(s), payload: first === s ? '' : payloadEnum(first) };
          }), messages: [] },
      };
    }
    return out;
  });
