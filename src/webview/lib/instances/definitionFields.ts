import { frameName } from '../frames';
import { byPriority } from '../frameSettings';
import { addressWords, payloadRule, valueOf } from '../../../core/protocols';
import { addressIsLabel, sampleOf, type FrameText } from './sharedEdit';
import type { Encoding, InstanceDesign } from './types';

/** What can be typed for an encoding: what it is called, and for each frame its fields with their labels. */
export function fieldsOfEncoding(d: InstanceDesign, e: Encoding, i: number, typed: Record<string, FrameText>): { title: string; bus: boolean; frames: { id: string; fields: [key: keyof FrameText, label: string][] }[] } {
  const bus = sampleOf(d, e.id)?.bus;
  return {
    title: e.name ?? (bus ? `As sent on ${bus.protocol}` : `Encoding ${i + 1}`), bus: !!bus,
    frames: e.frames.map((f) => {
      const [t, name] = [typed[f.id], frameName(bus, f)];
      const fields: [keyof FrameText, string][] = [['address', addressWords(bus).title], ['rate', 'Rate (Hz)']];
      if (bus && !valueOf(payloadRule(bus.protocol))?.fixed) fields.push(['payload', 'Payload, bytes']);
      if (bus && byPriority(bus) && !addressIsLabel(bus) && (!t.address.trim() || t.priority !== '')) fields.push(['priority', 'Priority']);
      if (bus) fields.push(['jitter', 'Jitter, ms']);
      return { id: f.id, fields: fields.map(([key, label]) => [key, name ? `${label}, ${name}` : label]) };
    }),
  };
}
