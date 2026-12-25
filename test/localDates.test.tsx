import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { localDay } from '../src/webview/lib/day';
import { signedBy } from '../src/webview/lib/dispositions';
import type { Disposition } from '../src/webview/model/types';
import { moment } from '../src/webview/lib/people';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { ProjectProvider } from '../src/webview/model/store';
import { release, candidateOf } from '../src/webview/lib/baselines';
import { releasable } from './releaseFixture';

/* Issue #297: a time is stored in UTC and read in the time zone of the computer, so that an evening is not the next day. */

const was = process.env.TZ;
afterEach(() => { process.env.TZ = was; });

const accepted = { reviewer: 'Ann', date: '2026-12-25T03:30:00.000Z' } as Disposition;

describe.each([
  ['America/Los_Angeles', '2026-12-25T03:30:00.000Z', '2026-12-24', '19:30'],
  ['Pacific/Auckland', '2026-12-24T20:30:00.000Z', '2026-12-25', '09:30'],
])('in %s', (zone, at, day, time) => {
  it('shows the day and the time of that place, and a day without a time as it is', () => {
    process.env.TZ = zone;
    expect(localDay(at)).toBe(day);
    expect(moment(at)).toBe(`${day} ${time}`);
    expect(signedBy({ ...accepted, date: at })).toBe(`Ann, ${day}`);
    expect(localDay('2026-05-06')).toBe('2026-05-06');
  });
  it('dates a release with that day, and stores the whole time in UTC', () => {
    process.env.TZ = zone;
    const made = release(releasable(), candidateOf(releasable()), '9.9', 'Ann', at);
    expect(made.project.baselines[0].date).toBe(at);
    act(() => navigate('baselines'));
    render(<ProjectProvider initial={made.project}><Shell /></ProjectProvider>);
    expect(screen.getByText(new RegExp(`Released, ${day}`))).toBeTruthy();
  });
});
