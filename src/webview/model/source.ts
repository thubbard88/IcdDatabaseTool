import type { Governed } from '../../core/model/governed';
import { noRelease } from '../lib/noRelease';

/** Where the project on screen came from, what may be done with it, and whether storage answers. Pure: only what the host said last counts. */
export interface Source {
  /** The short name of the place, and the kind of storage. */
  name?: string;
  kind?: 'folder' | 'postgres';
  /** Where the extension keeps the project, as text to show; absent in a browser or with no folder chosen. */
  folder?: string;
  /** False while nothing has been written to the folder yet. */
  stored: boolean;
  /** True in a plain browser, where there is no extension to read or write files. */
  preview?: boolean;
  /** The name recorded with every change, once it is known. */
  user?: string;
  /** The storage cannot be reached, or what it holds cannot be used, at the moment. */
  trouble?: { offline: boolean; message: string };
  /** It is how the folder was when it was last open here, and the folder is still being read. */
  unchecked?: boolean;
  /** The project cannot be edited, and why. See `Access` in storage/repository.ts. */
  readOnly?: string;
  /** How the project stands, when it is governed. */
  governed?: Governed;
}

type Place = Pick<Source, 'folder' | 'name' | 'kind'>;
type Rights = Pick<Source, 'readOnly' | 'governed'>;

/** A project came from the host, whole. Trouble with storage is told after it, when there is any. */
export const cameFrom = ({ folder, name, kind, user, unchecked, readOnly, governed }: Place & Rights & Pick<Source, 'user' | 'unchecked'>, stored: boolean): Source =>
  ({ folder, name, kind, stored, user, unchecked, readOnly, ...(governed ? { governed } : {}) });
export const withRights = ({ governed: _was, ...src }: Source, { readOnly, governed }: Rights): Source => ({ ...src, readOnly, ...(governed ? { governed } : {}) });
export const placedIn = (src: Source, { folder, name, kind }: Place): Source => ({ ...src, folder, name, kind, stored: true });

/** Why nothing can be released while storage cannot be reached. */
export const offlineWhy = ({ trouble }: Source): string | undefined => (trouble?.offline ? noRelease(trouble.message) : undefined);
