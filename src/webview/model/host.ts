import type { ToHost, ToWebview } from '../../storage/messages';

/** The link to the extension host. Absent in a plain browser and in tests. */
interface VsCodeApi {
  postMessage(message: ToHost): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

let api: VsCodeApi | undefined;
let tried = false;

export function host(): VsCodeApi | undefined {
  if (!tried) {
    tried = true;
    api = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : undefined;
  }
  return api;
}

export function onHostMessage(handler: (message: ToWebview) => void): () => void {
  const listener = (e: MessageEvent<ToWebview>) => handler(e.data);
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
