// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/** Each button that hands on the project waits until the folder has been checked. A new one that forgets it is found here. */
it('every file with an export, a copy or a commit has its buttons in UntilChecked', () => {
  const root = join(import.meta.dirname, '../src/webview');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx') && !f.startsWith('model'));
  const hands = files.filter((f) => /\b(saveFile|saveBytes|chooseExportFolder|clipboard\.writeText|commitChanges)\(/.test(readFileSync(join(root, f), 'utf8')));
  expect(hands.length).toBeGreaterThan(14);
  expect(hands.filter((f) => !readFileSync(join(root, f), 'utf8').includes('<UntilChecked>'))).toEqual([]);
});
