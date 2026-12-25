/** How the records of a list are told apart and found. For storage and the webview alike; see types.ts on why it only points there. */
export { keyOf, pairsOf, same, valueAt } from '../webview/lib/diff';
/** Identifies exactly this content. */
export { checksum } from '../webview/lib/sha256';
