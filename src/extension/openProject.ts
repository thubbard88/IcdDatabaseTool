import { isDeepStrictEqual } from 'node:util';
import { diff } from '../core/diff';
import type { Act } from '../core/lasting';
import type { Governed } from '../core/model/governed';
import type { Project } from '../core/model/types';
import { setFromText, withChangeSet } from '../core/changeSet';
import { received, toSend } from '../core/stored/records';
import type { HandedOver, PageAddress } from '../storage/messages';
import type { Location } from '../storage/location';
import { EMPTY, UnreachableError, type Access, type ProjectRepository, type Stored } from '../storage/repository';

/**
 * One opening of one project, and what is known of it: what is stored, what may be done, what is wrong with storage, and
 * where the page was left. What changes these is pure. session.ts opens and closes sessions, and desk.ts tells the page.
 */

const VERSIONS_KEPT = 8;

/** What is stored, as far as known. */
export interface Known {
  revision: string;
  /** Projects by revision, so unsaved edits can be put back on the version they were made on. None yet: nothing is shown. */
  versions: ReadonlyMap<string, Project | undefined>;
  /** What a refused save or act gave the page already. The watch finds it once more, and that is no news. */
  told?: string;
}

/** Why it cannot be edited, as last found out, and how it stands when it is a governed project. */
export interface Rights { readOnly?: string; governed?: Governed }

export interface Trouble { offline: boolean; message: string }

/** While a picture is shown: the place kept from last time, what the picture gave for it, and the page that is open as long as nobody has moved. */
export interface Left { kept: unknown; given?: PageAddress; page?: PageAddress }

export interface Session {
  id: number;
  at?: Location;
  /** The location as people are shown it. */
  label?: string;
  repository?: ProjectRepository;
  known: Known;
  rights: Rights;
  /** What is wrong with the storage, as last told to the webview. */
  trouble?: Trouble;
  watching?: { dispose(): void };
  /** The revision of the version that the page was given last. What comes next can be said as what differs from it. */
  onPage?: string;
  /** Where the page was sent with the last `project`. */
  placeSent?: PageAddress;
  /** What was last said about its commit history, so that it is not repeated on every reload. */
  warned?: string;
  /** What was last read, and is being held against its history. */
  doubted?: Stored;
  /** The latest that was read, while a question about kept edits is open and nothing is shown yet. */
  first?: Stored;
  /** A picture is shown, and what is stored has not been read yet. Settles when that is done, or failed. */
  unchecked?: Promise<void>;
  left?: Left;
  /** The save that the page asked for, while it is under way. Never fails. */
  saving?: Promise<void>;
  /** Its edits are being stored without the page. Never fails. */
  storingAlone?: Promise<void>;
  /** The latest version of its edits that the page has told of. What it told before the project was left was asked about. */
  heard?: number;
  /** What the page told of this version of its edits could not be used, and the whole project was asked for. Until it comes, these edits are not among those that are held. */
  wanted?: number;
  /** The same of a commit or a release, which is held nowhere. */
  wantedAct?: Act;
  /** Edits that came after it was left are kept there. */
  aside?: Promise<string>;
}

/**
 * For work that nobody waits for, done in parts: goes on in a moment, and not while a save is under way. That one can have the
 * lock on the project, and then everybody else who saves would wait for this work too.
 */
export function inQuiet(s: Pick<Session, 'saving' | 'storingAlone'>, goOn: () => void): void {
  setTimeout(() => {
    const save = s.saving ?? s.storingAlone;
    if (save) void save.then(() => inQuiet(s, goOn));
    else goOn();
  });
}

/** The project that a page hands over, or why what it sent cannot be used. */
export function handedOver(k: Known, { base, project, set: text }: { base: string } & Partial<HandedOver>): { project: Project } | { misfit: string } {
  if (project) return { project: received(project) };
  const [set, was] = [setFromText(text ?? ''), k.versions.get(base)];
  if (!set) return { misfit: 'it is no set' };
  if (!was) return { misfit: `the revision ${base} is not known here` };
  const put = withChangeSet(toSend(was), base, set);
  return 'misfit' in put ? put : { project: received(put.made) };
}

export const NOTHING_KNOWN: Known = { revision: EMPTY, versions: new Map() };
export const isShown = (s: Session): boolean => s.known.versions.size > 0;

/** This is stored now. The version that unsaved edits were made on, `needed`, stays however old it is. */
export function nowStored(k: Known, revision: string, project: Project | undefined, needed?: string): Known {
  const versions = new Map(k.versions);
  versions.delete(revision);
  versions.set(revision, project);
  while (versions.size > VERSIONS_KEPT) versions.delete([...versions.keys()].find((x) => x !== needed)!);
  return { revision, versions };
}
/** The same for what is stored in the place of what a page wanted to change, and is given to it with the refusal. */
export const refusedFor = (k: Known, { revision, project }: Pick<Stored, 'revision' | 'project'>, needed?: string): Known => ({ ...nowStored(k, revision, project, needed), told: revision });
/** One more version, without a word on what is stored now. */
export const alsoKnown = (k: Known, revision: string, project: Project | undefined): Known => ({ ...k, versions: new Map(k.versions).set(revision, project) });
/** What edits on `base` were made on. When the data has gone since, what it last was. */
export const madeOn = (k: Known, base: string): Project | undefined => k.versions.get(base) ?? [...k.versions.values()].filter((p) => p !== undefined).pop();

/** Another answer than before on what may be done. Undefined when it is the same. */
export function rightsAfter(r: Rights, access: Access): Rights | undefined {
  const readOnly = access.edit ? undefined : access.why;
  return readOnly === r.readOnly && isDeepStrictEqual(access.governed, r.governed) ? undefined : { readOnly, governed: access.governed };
}
/** The rights as they are, in the words of storage, with how the project stands now. */
export const standingNow = (r: Rights, governed: Governed): Access => ({ ...(r.readOnly === undefined ? { edit: true } : { edit: false, why: r.readOnly }), governed });

export const troubleOf = (e: Error | undefined): Trouble | undefined => e && { offline: e instanceof UnreachableError, message: e.message };

export const samePage = (a: PageAddress | undefined, b: PageAddress | undefined) => a?.screen === b?.screen && a?.param === b?.param && diff(a?.target ?? {}, b?.target ?? {}).length === 0;
/** The page that is open is another one. The page a picture led to does not take the place of the one that was left. Another one, chosen since, does, and is to be kept. */
export const wentTo = (left: Left | undefined, page: PageAddress): { left?: Left; keep?: PageAddress } =>
  (left && (!left.page || samePage(left.page, page)) ? { left: { ...left, page } } : { keep: page });
