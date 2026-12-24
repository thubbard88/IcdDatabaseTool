import { host } from '../model/host';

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
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
