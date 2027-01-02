/**
 * The parts of an entry of `requirementFiles`, or why nothing is read for it. The reader (storage/requirementFiles.ts) goes by
 * it, and the form of the setting says the same sentence before the entry is stored.
 */
export function patternParts(pattern: string): string[] | string {
  const plain = pattern.replaceAll('\\', '/');
  if (plain.startsWith('/') || /^[A-Za-z]:/.test(plain)) return `"${pattern}" is not relative to the project folder. Nothing is read for it.`;
  const parts = plain.split('/').filter((x) => x !== '' && x !== '.');
  if (parts.includes('..')) return `"${pattern}" leads out of the project folder with "..". Nothing is read for it.`;
  if (!pattern.trim()) return 'One of the entries for requirement files is empty.';
  // Two ** in a row say what one says, and would be gone through again and again.
  return parts.filter((x, i) => x !== '**' || parts[i - 1] !== '**');
}
