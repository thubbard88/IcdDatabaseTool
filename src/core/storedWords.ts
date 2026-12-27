/** What somebody else has changed, in words that fit where the project is kept: a database has no files to look for. */
const inDatabase = (kind: string | undefined) => kind === 'postgres';
export const changedText = (kind: string | undefined): string => (inDatabase(kind) ? 'The stored project changed' : 'The stored files changed');
export const holdsAllText = (kind: string | undefined): string => `${changedText(kind)}, and ${inDatabase(kind) ? 'it holds' : 'they hold'} every edit that you had here. Nothing is unsaved.`;
export const lostHistoryText = (kind: string | undefined, gone: string[]): string => `${changedText(kind)}, and ${inDatabase(kind) ? 'its' : 'their'} history no longer holds ${gone.join(', ')}.`;
