import { host, onHostMessage } from '../model/host';

/**
 * Saves text as a file. Inside the extension the host asks where to put it,
 * because a webview cannot download. In a browser it is a normal download.
 */
export function saveFile(name: string, text: string, type = 'text/csv'): void {
  const link = host();
  if (link) {
    link.postMessage({ type: 'export', name, text });
    return;
  }
  download(name, new Blob([text], { type }));
}

function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** In a browser the download has only been handed over: where it went, or whether it was refused, is not known here. */
export type SaveResult = { outcome: 'saved' | 'cancelled' | 'started' } | { outcome: 'failed'; message: string };

/** In pieces, because one call with every byte as an argument overflows the stack on a large file. */
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

let nextId = 1;

/** Saves bytes as a file and says how it went. */
export function saveBytes(name: string, bytes: Uint8Array, type: string): Promise<SaveResult> {
  const failed = (e: unknown): SaveResult => ({ outcome: 'failed', message: e instanceof Error ? e.message : String(e) });
  const link = host();
  if (!link) {
    try {
      download(name, new Blob([bytes as BlobPart], { type }));
      return Promise.resolve({ outcome: 'started' });
    } catch (e) {
      return Promise.resolve(failed(e));
    }
  }
  const id = nextId++;
  return new Promise((resolve) => {
    const stop = onHostMessage((m) => {
      if (m.type !== 'exported' || m.id !== id) return;
      stop();
      resolve(m.outcome === 'failed' ? { outcome: 'failed', message: m.message ?? 'The editor gave no reason.' } : { outcome: m.outcome });
    });
    try {
      link.postMessage({ type: 'exportBytes', id, name, base64: toBase64(bytes), size: bytes.length });
    } catch (e) {
      stop();
      resolve(failed(e));
    }
  });
}
