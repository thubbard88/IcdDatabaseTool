import * as path from 'node:path';

/**
 * Where the ICD data lives. It is the user's choice and is separate from this
 * extension: an absolute path (a `~` prefix is the home folder), or a path
 * relative to the open workspace folder.
 */
export function dataFolder(setting: string, workspace: string | undefined, home: string): string | undefined {
  const value = setting.trim();
  if (!value) return undefined;
  if (value === '~' || value.startsWith('~/') || value.startsWith(`~${path.sep}`)) return path.join(home, value.slice(1));
  if (path.isAbsolute(value)) return value;
  return workspace ? path.join(workspace, value) : undefined;
}
