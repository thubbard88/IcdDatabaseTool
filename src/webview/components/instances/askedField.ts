import { frameName } from '../../../core/frames';
import { definitionText } from '../../../core/instances/sharedEdit';
import { fieldsOfEncoding } from '../../../core/instances/definitionFields';
import type { DefinitionRevision, InstanceDesign } from '../../../core/instances/types';
import type { Target } from '../../../core/places';
import { asBus, encodingProtocols } from '../../../core/eligibility';
import type { Project } from '../../../core/model/types';

/** What a link to a definition can be about, in words. The keys are the boxes of core/eligibility.ts. */
const WORDS: Record<string, string> = {
  signals: 'its signals', frame: 'a frame', address: 'the ID or label', payload: 'the payload length', position: 'the bit positions', scaling: 'the scaling',
  sdi: 'what the SDI bits mean', ssm: 'what the SSM bits mean', rate: 'the rate',
};

export interface Asked {
  /** The frame and the value of the box in the form of the definition, where that has one. */
  box?: [frame: string, key: 'address' | 'rate' | 'payload'];
  said: string;
}

/**
 * A link to what a revision does not state (`target.box`, and `target.packing` for the frame or encoding). The form of a
 * working definition holds the ID, the rate and the payload length of a frame; for the rest the field is named.
 */
export function askedField(d: InstanceDesign, r: DefinitionRevision, t: Target | undefined, project?: Project): Asked | undefined {
  if (!t?.box || t.revision !== r.id) return undefined;
  const i = r.encodings.findIndex((e) => e.id === t.packing || e.frames.some((f) => f.id === t.packing));
  const e = r.encodings[i];
  const frame = e?.frames.find((f) => f.id === t.packing) ?? e?.frames[0];
  const protocols = e && project ? encodingProtocols(project, r, e) : [];
  const name = frame && frameName(protocols.length === 1 ? asBus(protocols[0]) : undefined, frame);
  const where = e ? ` of ${name || (frame && frame.id) || e.name}${e.name ? ` (${e.name})` : ''}` : '';
  const said = `Not stated in ${r.name} ${r.label}: ${WORDS[t.box] ?? t.box}${where}.`;
  if (r.state !== 'working') return { said: `${said} This revision is released, so make a new one to state it.` };
  const key = t.box === 'address' || t.box === 'payload' ? t.box : undefined;
  const has = key && frame && fieldsOfEncoding(d, e, i, definitionText(d, r).frames).frames.find((f) => f.id === frame.id)?.fields.some(([k]) => k === key);
  return has ? { box: [frame.id, key!], said } : { said: `${said} There is no box for it on this page yet.` };
}
