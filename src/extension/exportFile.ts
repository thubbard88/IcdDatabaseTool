import type { ToHost, ToWebview } from '../storage/messages';

/** Writing an exported file where the user chooses. Knows nothing of the editor, so it can be tested on its own. */

type ExportMessage = Extract<ToHost, { type: 'export' | 'exportBytes' }>;

export interface SaveUi<T> {
  /** Asks where to put it; undefined when the user cancels. */
  choose(name: string): Promise<T | undefined>;
  write(target: T, bytes: Uint8Array): Promise<void>;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The bytes of a message, checked against the count sent with them. */
function decode(m: Extract<ExportMessage, { type: 'exportBytes' }>): Uint8Array {
  const bytes = new Uint8Array(Buffer.from(m.base64, 'base64'));
  if (bytes.length !== m.size) throw new Error(`${m.name} arrived incomplete (${bytes.length} of ${m.size} bytes), so it was not written. Try again.`);
  return bytes;
}

/** Text exports answer nothing and throw when they fail, as they always have. Byte exports always say how it went. */
export async function exportFile<T>(m: ExportMessage, ui: SaveUi<T>): Promise<Extract<ToWebview, { type: 'exported' }> | undefined> {
  if (m.type === 'export') {
    const target = await ui.choose(m.name);
    if (target !== undefined) await ui.write(target, new TextEncoder().encode(m.text));
    return undefined;
  }
  try {
    const bytes = decode(m);
    const target = await ui.choose(m.name);
    if (target === undefined) return { type: 'exported', id: m.id, outcome: 'cancelled' };
    await ui.write(target, bytes);
    return { type: 'exported', id: m.id, outcome: 'saved' };
  } catch (e) {
    return { type: 'exported', id: m.id, outcome: 'failed', message: reason(e) };
  }
}
