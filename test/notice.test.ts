// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { noLinks } from '../src/extension/notice';

/** How the editor finds links in a notification: parseLinkedText in src/vs/base/common/linkedText.ts of VS Code. */
const LINK = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/i;

it('makes no link of a name in a notification', () => {
  for (const name of ['[Open](command:workbench.action.terminal.new)', '[a][b](command:x "y")', '[Open](https://example.com)']) {
    const text = `ICD Workbench: These approvals are missing: ${name}.`;
    expect(text).toMatch(LINK);
    expect(noLinks(text)).not.toMatch(LINK);
  }
  expect(noLinks('Bus [CAN-A] (spare) was removed.')).toBe('Bus [CAN-A] (spare) was removed.');
});

it('is asked for every notification that is not a dialog', () => {
  const root = resolve(__dirname, '../src/extension');
  const calls = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).flatMap((f) => readFileSync(join(root, f), 'utf8').split('\n').filter((line) => /\.show(Error|Warning|Information)Message\(/.test(line)));
  expect(calls.length).toBeGreaterThan(5);
  expect(calls.filter((line) => !line.includes('modal: true') && !/Message\(noLinks\(/.test(line))).toEqual([]);
});
