import type { AnalogChannel, Bus, Frame, LayoutField, Message, Project, Realization, Signal } from '../../core/model/types';
import { codeName } from './analogCode';
import { channelsOf } from './analogPolicy';
import { enumClash, namedEnum, sameEnum } from './codeEnums';
import { instanceCodes } from './codeInstances';
import { busNameProblem, frameCodeName, isBasicType } from './codegen';
import { faultText, nameFault, type NameUse } from './codeNames';
import { codeEntries } from './frames';
import { carriesChannels } from '../../core/protocols';
import { busByName, messageById, signalById } from './routing';

/** Names already in the project that the header generator refuses. */

export interface CodeNameFault {
  /** Tells the faults apart: the kind, the record and the name. */
  about: string;
  /** The name of a message or an enumeration value is changed in its record. The others are part of a layout. */
  inRecord: boolean;
  name: string;
  text: string;
  /** Only the C++ header refuses it. */
  cppOnly: boolean;
  /** The record that holds the name, or that it was made for. */
  message?: Message;
  signal?: Signal;
  /** Set when it is the name of a bus, which the whole header rests on. */
  bus?: Bus;
  /** Where the name goes into a header. */
  places: { realization: Realization; frame?: Frame; field?: LayoutField; channel?: AnalogChannel }[];
}

/**
 * One for each name, however many frames and analog channels use it. Looks at what generateHeader looks at: a frame
 * without a layout or code settings has nothing in a header yet, and an example is not part of the design. An analog channel is looked at as soon as it has a
 * converter, before its scaling is stated, since that is all its name in code depends on.
 */
export function codeNameFaults(p: Project): CodeNameFault[] {
  const out = new Map<string, CodeNameFault>();
  const look = (about: string, name: string, what: string, place: CodeNameFault['places'][number], more: { use?: NameUse; message?: Message; signal?: Signal } = {}) => {
    const fault = nameFault(name, more.use);
    if (!fault) return;
    const known = out.get(about);
    if (known) {
      known.cppOnly &&= fault.cppOnly;
      if (!known.places.some((x) => x.frame === place.frame && x.field === place.field && x.channel === place.channel)) known.places.push(place);
      return;
    }
    out.set(about, { about, inRecord: !!more.message || more.use === 'value', name, text: `${what}: ${faultText(name, fault)}`, cppOnly: fault.cppOnly, message: more.message, signal: more.signal, places: [place] });
  };
  const converted = (c: AnalogChannel) => [c.source, ...c.receivers].some((e) => e.kind === 'converter');
  for (const bus of p.buses) {
    if (!p.realizations.some((r) => r.bus === bus.name && !r.example && (r.frames.some((f) => f.layout && f.code) || (carriesChannels(bus) && channelsOf(p, r).some(converted))))) continue;
    const inC = busNameProblem(p.buses, bus.name, false);
    const text = inC ?? busNameProblem(p.buses, bus.name, true);
    if (text) out.set(`bus/${bus.id}`, { about: `bus/${bus.id}`, inRecord: true, name: bus.name, text, cppOnly: !inC, bus, places: [] });
  }
  const codes = instanceCodes(p);
  for (const realization of p.realizations.filter((r) => !r.example)) {
    const message = messageById(p, realization.messageId);
    for (const frame of realization.frames) {
      if (!frame.layout || !frame.code) continue;
      const at = { realization, frame };
      const own = frame.code.name;
      // The name of an instance is made of that of its message, unless the shared frame has one of its own.
      if (message && codes.has(message.id) && own?.startsWith(message.name) && nameFault(message.name)) look(`message/${message.id}`, message.name, 'Message name', at, { message });
      else if (own !== undefined) look(`frame/${frame.id}`, own, 'Name of the frame in code', at);
      else if (message) {
        // The name of one of several frames is the message's with more after it, so the message is what has to change.
        const made = frameCodeName(realization, frame, message.name);
        look(`message/${message.id}`, nameFault(made) && nameFault(message.name) ? message.name : made, 'Message name', at, { message });
      }
      for (const field of frame.layout.fields) {
        for (const entry of codeEntries(field)) {
          const here = { ...at, field };
          const signal = signalById(p, entry.signalId ?? field.signalId ?? '');
          look(`field/${signal?.id ?? `${frame.id}/${field.tag}`}/${entry.name}`, entry.name, `Name of the field ${field.name} in code`, here, { signal });
          for (const type of new Set([entry.value, entry.raw])) {
            const source = isBasicType(type) ? undefined : namedEnum(p, type, entry.signalId ?? field.signalId)?.signal;
            if (!source) continue;
            look(`enum/${source.id}/${type}`, type, `Name of the enumeration of ${source.name} in code`, here, { signal: source });
            for (const v of source.enumValues!) if (!v.reserved) look(`value/${source.id}/${v.name}`, v.name, `Value ${v.value}`, here, { use: 'value', signal: source });
          }
        }
      }
    }
    const bus = busByName(p, realization.bus);
    if (!bus || !carriesChannels(bus)) continue;
    for (const channel of channelsOf(p, realization)) {
      const signal = signalById(p, channel.signalId);
      if (!signal || !converted(channel)) continue;
      const here = { realization, channel };
      if (message) look(`message/${message.id}`, message.name, 'Message name', here, { message });
      const name = codeName(channel, signal);
      if (channel.code?.name !== undefined) look(`channel/${channel.id}`, name, 'Name of the analog channel in code', here, { signal });
      else look(`field/${signal.id}/${name}`, name, `Name of ${signal.name} in code`, here, { signal });
    }
  }
  return [...out.values()];
}

export interface EnumClash {
  /** The bus, the name and the two signals. */
  about: string;
  bus: string;
  type: string;
  signals: [Signal, Signal];
  text: string;
  places: { realization: Realization; frame: Frame; field: LayoutField }[];
}

/** One for each two signals whose enumerations differ and would have one name in the header of a bus. */
export function enumClashes(p: Project): EnumClash[] {
  const out = new Map<string, EnumClash>();
  const first = new Map<string, { signal: Signal; place: EnumClash['places'][number] }>();
  for (const realization of p.realizations.filter((r) => !r.example)) for (const frame of realization.frames) {
    if (!frame.layout || !frame.code) continue;
    for (const field of frame.layout.fields) for (const entry of codeEntries(field)) for (const type of new Set([entry.value, entry.raw])) {
      const meant = isBasicType(type) ? undefined : namedEnum(p, type, entry.signalId ?? field.signalId);
      if (!meant) continue;
      const place = { realization, frame, field };
      const key = JSON.stringify([realization.bus, type]);
      const known = first.get(key) ?? { signal: meant.signal, place };
      first.set(key, known);
      const other = meant.rival ?? (sameEnum(known.signal, meant.signal) ? undefined : known.signal);
      if (!other) continue;
      const about = [realization.bus, type, ...[other.id, meant.signal.id].sort()].join('/');
      const clash = out.get(about) ?? { about, bus: realization.bus, type, signals: [other, meant.signal], text: enumClash(type, other, meant.signal), places: meant.rival ? [] : [known.place] };
      if (!clash.places.some((x) => x.frame === frame && x.field === field)) clash.places.push(place);
      out.set(about, clash);
    }
  }
  return [...out.values()];
}
