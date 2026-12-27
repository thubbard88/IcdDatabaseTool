import { changeSetOf, setFromText, setToText, withChangeSet } from '../../core/changeSet';
import { withMarks } from '../../core/people';
import { received, toSend } from '../../core/stored/records';
import type { Project } from '../../core/model/types';
import type { HandedOver, OnTop, ToHost } from '../../storage/messages';

/**
 * What the page hands over of its edits: what differs from the stored version they were made on, and where that does not
 * do, the whole project. Knows what the host could not use. The host answers such a set with `wanted`, and gets the same
 * again, whole.
 */

type Told = Extract<ToHost, { type: 'draft' | 'save' }>;
type Message = Pick<Told, 'type' | 'session' | 'version' | 'base'> & Pick<Extract<ToHost, { type: 'save' }>, 'act'> & Pick<Extract<ToHost, { type: 'draft' }>, 'asks'>;

export class HandOver {
  /** The host does not have the version of this name that the page has. */
  private unusable?: { session: number; base: string };
  /** The save that was sent last. */
  private last?: { message: Message; project: Project };
  /** The last draft that was sent whole. */
  private wholeDraft?: { session: number; version: number; base: string };

  /** The last save that the page has heard was stored. */
  private told?: { session: number; no: number };

  constructor(private readonly to: (m: ToHost) => void) {}

  /** From now on every message says that the page knows of this save. */
  heard(session: number, no: number | undefined): void {
    if (no) this.told = { session, no };
  }
  /** Hands over a message that is ready, such as that nothing is unsaved. */
  post(m: Told): void {
    this.to(this.told?.session === m.session ? { ...m, heard: this.told.no } : m);
  }

  /** `saved` is the project stored as `base`. Without it, the whole is sent. */
  send(message: Message, project: Project, saved?: Project): void {
    if (message.type === 'save') this.last = { message, project };
    const { session, version, base } = message;
    const unusable = this.unusable?.session === session && this.unusable.base === base;
    const set = saved && !unusable ? changeSetOf(toSend(saved), toSend(project), base) : undefined;
    if (!set && message.type === 'draft') this.wholeDraft = { session, version, base };
    const handed: HandedOver = set ? { set: setToText(set) } : { project: toSend(project) };
    this.post({ ...message, ...handed } as Told);
  }

  /** The host asks for the whole. `working` is what is unsaved now, if anything. Of what was left since, everything was sent. */
  wanted(of: Told['type'], session: number, version: number, now: { session: number; version: number; base: string; working?: Project; unasked?: Message['asks'] }, waits: boolean): void {
    if (session !== now.session) return;
    this.unusable = { session, base: now.base };
    const { last, wholeDraft: whole } = this;
    if (of === 'save') {
      if (waits && last?.message.session === session && last.message.version === version) this.send(last.message, last.project);
      return;
    }
    // The answer to a question before this one.
    if (whole?.session === session && whole.base === now.base && whole.version >= version) return;
    const draft = { type: 'draft' as const, session, version: now.version, base: now.base };
    if (now.working) this.send({ ...draft, asks: now.unasked }, now.working); else this.post(draft);
  }
}

/** A version that the host sent as what differs from one that the page has, with its marks. Undefined where the page does not have that one, or the set does not fit it. */
export function fromHost(held: readonly { revision: string; disk: Project }[], text: string, marks: Project['lastChanged']): Project | undefined {
  const set = setFromText(text);
  const at = set && held.find((x) => x.revision === set.base);
  const got = at && withChangeSet(toSend(at.disk), at.revision, set);
  return got && 'made' in got ? received(withMarks(got.made, marks)) : undefined;
}

/** What is stored after a save that went on top of others' work, from what was `sent`. Undefined where what the host said does not fit that. */
export function putTogether(sent: Project, { sent: revision, set, project }: OnTop, marks: Project['lastChanged']): Project | undefined {
  return project ? received(project) : fromHost([{ revision, disk: sent }], set ?? '', marks);
}
