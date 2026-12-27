import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { named, stored } from '../src/storage/names';
import { keptToShow } from '../src/storage/records';
import { pathsOfValue } from '../src/webview/lib/bindings/paths';
import { markChanges } from '../src/webview/lib/people';
import { endVisit } from '../src/webview/lib/intros';
import { ProjectProvider } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { Software } from '../src/webview/screens/Software';
import { withIntegration } from './integrationFixture';

/* Issue #276 with #261 and #297: the names, dates and introduction of the page of signal bindings. */

const was = process.env.TZ;
beforeEach(() => { localStorage.clear(); endVisit(); });
afterEach(() => { cleanup(); process.env.TZ = was; });
const page = () => render(<ProjectProvider initial={named(withIntegration(stored(sampleProject())))}><Software /></ProjectProvider>);

describe('the page of signal bindings', () => {
  it('has a short introduction, whole on the first visit and folded to one sentence after that', () => {
    page();
    const rest = () => screen.getByText(/follow from the subscriptions/);
    expect(rest().hidden).toBe(false);
    cleanup();
    endVisit();
    page();
    expect(rest().hidden).toBe(true);
    expect(screen.getByRole('button', { name: 'More about this screen' })).toBeTruthy();
  });

  it('says when a binding was saved as the day and time of this computer', () => {
    process.env.TZ = 'America/Los_Angeles';
    const bare = withIntegration(stored(sampleProject()));
    // ADC-1 sends the airspeed by two paths. A name is on a row once it says which.
    const bound = { ...bare, signalBindings: bare.signalBindings!.map((b) => { const path = pathsOfValue(named(bare), b)[0]; return path ? { ...b, frameId: path.frameId, ...(path.port ? { port: path.port } : {}) } : b; }) };
    const marked = markChanges(keptToShow({ ...bound, signalBindings: [] }), keptToShow(bound), 'Ann', '2026-12-25T03:30:00.000Z');
    render(<ProjectProvider initial={{ ...named(bound), lastChanged: marked.lastChanged }}><Software /></ProjectProvider>);
    fireEvent.click(screen.getAllByText('ADAHRS_L_CAS')[0]);
    expect(screen.getByText(/^Last saved by Ann/).textContent).toContain('2026-12-24 19:30');
  });

  it('is called by its name in the guides, not by the name it had before', () => {
    const guides = readdirSync('docs').filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`);
    // In the README, Software is the group of tabs that holds it.
    expect(guides.filter((f) => readFileSync(f, 'utf8').includes('**Software**'))).toEqual([]);
  });
});
