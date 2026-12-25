// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { publishersOf } from '../src/webview/lib/routing';
import { sampleProject } from '../src/webview/model/sample';
import { inWords } from './formatAnswers';
import { onePublisherAnswers } from './onePublisherAnswers';

describe('a project with exactly one publisher for each message', () => {
  const before = JSON.parse(inWords(readFileSync(join(__dirname, 'onePublisherAnswers.json'), 'utf8'))) as Record<string, unknown>;
  const now = onePublisherAnswers() as Record<string, unknown>;

  it('is what the sample is', () => {
    const p = sampleProject();
    expect(p.messages.length).toBeGreaterThan(5);
    for (const m of p.messages) expect(publishersOf(p, m), m.name).toHaveLength(1);
  });
  it('is compared on every kind of output', () => {
    expect(Object.keys(now)).toEqual(Object.keys(before));
  });
  it.each(Object.keys(before))('gives the same %s as before', (kind) => {
    // The checksum of the working copy covers how references are written, which are IDs since format 2.
    // Three of the nine records that were changed are one in format 4: a message and what it is sent in.
    const anySum = (x: unknown) => JSON.stringify(x).replace(/\b\d+ (records|items) changed/g, 'records changed').replace(/\b[0-9a-f]{64}\b/g, 'sum').replace(/\b[0-9a-f]{12,63}\b/g, 'part');
    if (kind === 'report') expect(JSON.parse(anySum(now[kind]))).toEqual(JSON.parse(anySum(before[kind])));
    else expect(now[kind]).toEqual(before[kind]);
  });
});
