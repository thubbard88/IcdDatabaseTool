import type { ToHost, ToWebview } from '../storage/messages';

/** Writing an exported file where the user chooses. Knows nothing of the editor, so it can be tested on its own. */

type ExportMessage = Extract<ToHost, { type: 'export' | 'exportBytes' }>;

export interface SaveUi<T> {
  /** Asks where to put it; undefined when the user cancels. */
  choose(name: string): Promise<T | undefined>;
  write(target: T, bytes: Uint8Array): Promise<void>;
}

/** A folder the user chose for several files. */
export interface FolderUi {
  /** The file at this path below it, or undefined when there is none. */
  read(path: string): Promise<Uint8Array | undefined>;
  write(path: string, bytes: Uint8Array): Promise<void>;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The bytes of a message, checked against the count sent with them. */
function decode(m: Extract<ExportMessage, { type: 'exportBytes' }>): Uint8Array {
  const bytes = new Uint8Array(Buffer.from(m.base64, 'base64'));
  if (bytes.length !== m.size) throw new Error(`${m.name} arrived incomplete (${bytes.length} of ${m.size} bytes), so it was not written. Try again.`);
  return bytes;
}

/** Writes below a folder the user chose. What is there with other content stays, since it may be what someone builds from. */
async function intoFolder(ui: FolderUi | undefined, path: string, bytes: Uint8Array): Promise<void> {
  if (!ui) throw new Error('The folder is not known any more. Choose it again.');
  if (!path.split('/').every((x) => /^[A-Za-z0-9._-]+$/.test(x) && !/^\.+$/.test(x))) throw new Error(`${path} is not a file below the folder that was chosen.`);
  const had = await ui.read(path);
  if (!had) return ui.write(path, bytes);
  if (Buffer.compare(had, bytes)) throw new Error('There is already a file with this name and other content. It was not replaced. Move it, or choose another folder.');
}

/** Text exports answer nothing and throw when they fail, as they always have. Byte exports always say how it went. */
export async function exportFile<T>(m: ExportMessage, ui: SaveUi<T>, folderOf: (id: number) => FolderUi | undefined = () => undefined): Promise<Extract<ToWebview, { type: 'exported' }> | undefined> {
  if (m.type === 'export') {
    const target = await ui.choose(m.name);
    if (target !== undefined) await ui.write(target, new TextEncoder().encode(m.text));
    return undefined;
  }
  try {
    const bytes = decode(m);
    if (m.folder !== undefined) {
      await intoFolder(folderOf(m.folder), m.name, bytes);
      return { type: 'exported', id: m.id, outcome: 'saved' };
    }
    const target = await ui.choose(m.name);
    if (target === undefined) return { type: 'exported', id: m.id, outcome: 'cancelled' };
    await ui.write(target, bytes);
    return { type: 'exported', id: m.id, outcome: 'saved' };
  } catch (e) {
    return { type: 'exported', id: m.id, outcome: 'failed', message: reason(e) };
  }
}
