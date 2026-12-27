/**
 * What the core may use beside the language itself: things that a browser, a webview and Node all have, in the form that the core
 * uses them. For tsconfig.core.json only, which knows neither the DOM nor Node. What is not here is not for the core.
 */
declare function structuredClone<T>(value: T): T;

type BufferSource = ArrayBuffer | ArrayBufferView<ArrayBuffer>;
declare class TextEncoder { encode(text?: string): Uint8Array<ArrayBuffer> }
declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean });
  decode(bytes?: ArrayBuffer | ArrayBufferView): string;
}
declare class URL { constructor(url: string); readonly protocol: string; readonly href: string }
declare const crypto: {
  getRandomValues<T extends ArrayBufferView>(into: T): T;
  readonly subtle: { digest(algorithm: 'SHA-256', data: BufferSource): Promise<ArrayBuffer> };
};

interface ReadableStream<T> { getReader(): { read(): Promise<{ done: false; value: T } | { done: true; value?: undefined }>; cancel(): Promise<void> } }
interface ByteStream {
  readonly writable: { getWriter(): { write(bytes: BufferSource): Promise<void>; close(): Promise<void> } };
  readonly readable: ReadableStream<unknown>;
}
declare class CompressionStream implements ByteStream { constructor(format: 'deflate-raw'); readonly writable: ByteStream['writable']; readonly readable: ByteStream['readable'] }
declare class DecompressionStream implements ByteStream { constructor(format: 'deflate-raw'); readonly writable: ByteStream['writable']; readonly readable: ByteStream['readable'] }
