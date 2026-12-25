import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { validate } from '../src/cli/assess';
import { JsonRepository } from '../src/storage/jsonRepository';
import { runChecks } from '../src/webview/lib/checks';
import { sortFindings } from '../src/webview/lib/dispositions';
import { inMemory } from '../src/storage/inMemory';
import { named } from '../src/storage/names';
import { put, scratch } from './cliFolder';

/*
 * fixtures/accepted-warnings.json holds the files of a project as the version before #245 and #252 wrote them, c3fdcd1. Every warning
 * was accepted there, when rows, texts and messages were still named by an ID. Do not make it again with a newer version.
 */
const FILES = JSON.parse(readFileSync(resolve('test/fixtures/accepted-warnings.json'), 'utf8')) as Record<string, string>;
const LATER = 'subscription-unavailable';
const open = async () => named((await inMemory(new JsonRepository(put(scratch(), FILES))).load())!.project);

it('a warning that was accepted when it was named by an ID is still accepted, and is not called changed', async () => {
  const p = await open();
  // The rule on what is subscribed came later (#307), so nobody could accept it then.
  const all = runChecks(p);
  const report = { ...all, findings: all.findings.filter((f) => f.rule !== LATER) };
  const sorted = sortFindings(report, p.dispositions);
  expect(sorted.stale.map((x) => [x.finding.id, x.finding.evidence, x.decision.evidence])).toEqual([]);
  expect(sorted.resolved).toEqual([]);
  expect(sorted.open.filter((f) => f.level === 'Warning')).toEqual([]);
  expect(sorted.accepted).toHaveLength(p.dispositions!.length);
  // Each kind whose row, text or link reads differently now.
  for (const rule of ['routing-no-sender', 'routing-no-reach', 'unassigned-layout', 'priority', 'membership', 'not-carried', 'code-name']) expect(sorted.accepted.map((x) => x.finding.rule), rule).toContain(rule);
  // It is the old file: these were named by the ID when they were accepted, and are not any more.
  const renamed = sorted.accepted.filter((x) => x.decision.item !== x.finding.item);
  expect(renamed.map((x) => x.decision.item)).toContain('ICD-PHY-0302 on A429-TX3');
  expect(renamed.map((x) => x.finding.item)).toContain('AirData_Status on A429-TX3');
});

it('the command line tool calls them accepted too, and gives the ID beside the name', async () => {
  const v = validate({ p: await open(), mark: (x: string) => x } as never).data as { findings: { rule: string; level: string; status: string; item: string; realizations: string[] }[]; unassessed: { item: string; realizations: string[] }[] };
  expect([...new Set(v.findings.filter((f) => f.level === 'Warning' && f.rule !== LATER).map((f) => f.status))]).toEqual(['accepted']);
  expect(v.findings.find((f) => f.rule === 'unassigned-layout')).toMatchObject({ item: 'AirData_Status on A429-TX3', realizations: ['ICD-PHY-0302'] });
  expect(v.findings.find((f) => f.rule === 'routing-no-subscriber')).toMatchObject({ item: 'Crew_Alerts', realizations: [] });
  expect(v.unassessed.find((u) => u.item === 'FCC_ModeCmd on CAN-A')!.realizations).toEqual(['ICD-PHY-0304']);
});
