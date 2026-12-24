/**
 * The neutral place to import the data model from. Storage uses this path, so
 * that it names nothing of the webview. The definitions themselves still sit
 * in src/webview/model/types.ts; docs/design/storage-backends.md says how to
 * move them here.
 */
export type * from '../webview/model/types';
