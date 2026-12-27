import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { analogSlow, choicesOf, isAnalog, missingOf, signalsOfLru, valueRowsOf, verdictOf, type Choice } from '../src/webview/lib/endToEndPath';
import { pathsOfLru } from '../src/webview/lib/bindings/paths';
import { pathRows, withMapping } from '../src/webview/lib/bindings/rows';
import { analogOf, pathsOf } from '../src/webview/lib/shared';
import { mappingFor } from '../src/webview/lib/sources';
import { delayText, marginText } from '../src/webview/lib/timing';
import { receiverDelays } from '../src/webview/lib/endToEndDelay';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { manyDevices } from './largeProject';
import { CAS, installed, twoPaths } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/* Step 4 of issue 307 (issue 321): one signal of one installed LRU along one path. */

afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ''; });

const opened = (p: Project) => named(fromFiles(toFiles(p)));
const open = (hash: string, project: Project) => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.location.hash = hash;
  return render(<ProjectProvider initial={project}><Shell /></ProjectProvider>);
};
const all = (p: Project): Choice[] => p.devices.flatMap((d) => signalsOfLru(p, d.id).flatMap((s) => choicesOf(p, d.id, s.signal.id)));
const verdict = (p: Project, c: Choice) => verdictOf(c, valueRowsOf(p, c), analogSlow(p, c));
const verdictShown = () => screen.getByRole('heading', { name: 'Result' }).closest('.panel')!.querySelector('.badge')!.textContent!.replace(/^\W+\s/, '');

describe('the figures are those of Timing', () => {
  for (const [name, make] of [['the sample project', () => opened(sampleProject())], ['the installed fixture', () => opened(installed())]] as const) {
    it(`slowest delay and margin, on every path of ${name}`, () => {
      const p = make();
      const timed = receiverDelays(pathsOf(p));
      const seen = new Set<unknown>();
      for (const c of all(p)) {
        const r = c.route?.result;
        if (!r) continue;
        seen.add(r);
        const same = isAnalog(r) ? analogOf(p).flatMap((x) => x.results).find((x) => x === r)
          : timed.find((x) => x.receiver === c.receiver && x.path.signal.id === c.signal.id && x.path.frame.id === c.route!.frame!.id);
        expect([delayText(r), marginText(r), r.worstMs, r.marginMs]).toEqual([delayText(same!), marginText(same!), same!.worstMs, same!.marginMs]);
      }
      // Every path that Timing has to a receiver is there.
      expect(timed.filter((x) => !seen.has(x))).toEqual([]);
      expect(timed.length).toBeGreaterThan(0);
    });
  }

  it('and the screen shows them', () => {
    const p = opened(sampleProject());
    const c = all(p).find((x) => x.route?.result && !isAnalog(x.route.result) && x.route.result.marginMs !== undefined)!;
    const r = c.route!.result!;
    open(`#/endtoend/${c.receiver}?signal=${c.signal.id}&receiver=${c.receiver}&frame=${c.route!.frame!.id}`, p);
    const table = within(screen.getByRole('region', { name: 'Parts of the delay' }));
    const total = table.getByRole('row', { name: /^End to end/ }).textContent;
    expect(total).toContain(delayText(r));
    expect(total).toContain(`Margin: ${marginText(r)}`);
  });
});

describe('what is missing never passes', () => {
  const noLimit = () => { const p = sampleProject(); return opened({ ...p, signals: p.signals.map(({ endToEndMs: _, ...s }) => s) }); };

  it('a signal without an end-to-end limit is unassessed', () => {
    const p = noLimit();
    const paths = all(p).filter((c) => c.receiver);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((c) => ['Verified', 'Estimated'].includes(verdict(p, c)))).toEqual([]);
    const c = paths.find((x) => x.route?.result)!;
    expect(missingOf(p, c).map((m) => m.text)).toContain('No end-to-end limit is set');
    // Also when every other need is met.
    expect(verdictOf({ ...c, state: 'no limit' }, [], false)).toBe('Unassessed');
  });

  it('and says so on the screen', () => {
    const p = noLimit();
    const c = all(p).find((x) => x.route?.result && verdict(p, x) === 'Unassessed')!;
    open(`#/endtoend/${c.receiver}?signal=${c.signal.id}&receiver=${c.receiver}&frame=${c.route!.frame!.id}`, p);
    expect(verdictShown()).toBe('Unassessed');
    expect(screen.getByRole('list', { name: 'What is missing' }).textContent).toContain('No end-to-end limit is set');
  });

  it('an estimate, an open need and a failed need each keep it from verified', () => {
    const c = { state: 'proven' } as Choice;
    const row = (v: 'meets' | 'fails' | 'unknown', key: 'rate' | 'error' = 'rate') => [{ key, label: 'x', verdict: v, text: '' }];
    expect(verdictOf(c, row('meets'), false)).toBe('Verified');
    expect(verdictOf({ ...c, state: 'estimated' }, [], false)).toBe('Estimated');
    expect(verdictOf(c, row('unknown'), false)).toBe('Unassessed');
    expect(verdictOf(c, row('unknown', 'error'), false)).toBe('Verified');
    expect(verdictOf(c, row('fails'), false)).toBe('Failed');
    expect(verdictOf(c, [], true)).toBe('Failed');
    expect(verdictOf({ state: 'incomplete' } as Choice, [], false)).toBe('Unassessed');
  });

  it('a receiver without a sample rate is named, with a link to it and the way back', () => {
    const p = opened(installed());
    const without = { ...p, devices: p.devices.map((d) => (d.id === 'FCC-A' ? { ...d, sampling: undefined } : d)) };
    open(`#/endtoend/FCC-A?signal=${CAS}`, without);
    expect(verdictShown()).toBe('Unassessed');
    const missing = within(screen.getByRole('list', { name: 'What is missing' }));
    fireEvent.click(missing.getByRole('link', { name: /FCC-A sampling rate is not configured/ }));
    expect(window.location.hash).toContain('#/devices/');
    fireEvent.click(screen.getByRole('button', { name: 'Back to End to end' }));
    expect(window.location.hash).toBe(`#/endtoend/FCC-A?signal=${CAS}`);
  });
});

describe('two physical paths', () => {
  it('are two choices for the sender, each with its own variables', () => {
    const base = opened(twoPaths());
    const sent = pathsOfLru(base, 'ADAHRS-L').flatMap((v) => v.paths).filter((x) => x.signalId === CAS);
    const got = pathsOfLru(base, 'FCC-A').flatMap((v) => v.paths).filter((x) => x.signalId === CAS);
    const p = ([['ADAHRS-L', 'CAN-A', 'can.out'], ['ADAHRS-L', 'A429-TX3', 'a429.out'], ['FCC-A', 'CAN-A', 'can.cas'], ['FCC-A', 'A429-TX3', 'a429.cas']] as const)
      .reduce<Project>((now, [device, bus, name]) => withMapping(now, pathRows(now, device).find((r) => r.signal.id === CAS && r.path?.bus === bus)!, 'variable', name), base);
    for (const x of [...sent, ...got.filter((y) => y.bus === 'CAN-A' || y.bus === 'A429-TX3')]) expect(mappingFor(p, x)?.variable).toBeTruthy();
    const toA = choicesOf(p, 'ADAHRS-L', CAS).filter((c) => c.receiver === 'FCC-A');
    expect(toA.map((c) => [c.route!.bus.name, mappingFor(p, c.tx!)?.variable, mappingFor(p, c.rx!)?.variable]).sort())
      .toEqual([['A429-TX3', 'a429.out', 'a429.cas'], ['CAN-A', 'can.out', 'can.cas']]);

    open(`#/endtoend/ADAHRS-L?signal=${CAS}`, p);
    const choose = screen.getByLabelText('Receiver and path') as HTMLSelectElement;
    for (const [bus, out, into] of [['CAN-A', 'can.out', 'can.cas'], ['A429-TX3', 'a429.out', 'a429.cas']]) {
      const option = [...choose.options].find((o) => o.textContent!.startsWith(`To FCC-A · ${bus}`))!;
      fireEvent.change(choose, { target: { value: option.value } });
      expect([...document.querySelectorAll('.e2e-path code')].map((x) => x.textContent)).toEqual([out, into]);
    }
  });
});

describe('a project with little in it', () => {
  it('an empty one says what to create first', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    open('#/endtoend', emptyProject());
    expect(screen.getByRole('heading', { name: 'Nothing to follow yet' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'No installed LRU yet' })).toBeTruthy();
    expect(errors.mock.calls).toEqual([]);
  });

  it('a link to an LRU or a path that is not there says so', () => {
    const p = opened(installed());
    open('#/endtoend/NOBODY', p);
    expect(screen.getByRole('heading', { name: 'No such LRU' })).toBeTruthy();
    cleanup();
    open(`#/endtoend/FCC-A?signal=${CAS}&frame=gone`, p);
    expect(screen.getByText(/path of this link is no longer there/)).toBeTruthy();
  });
});

describe('400 LRUs', () => {
  it('opens and chooses a signal quickly', () => {
    const p = manyDevices();
    // The bar works these out when the project opens, on every screen.
    open('#/philosophy', p);
    cleanup();
    let from = performance.now();
    open('#/endtoend', p);
    const opening = performance.now() - from;
    const select = screen.getByLabelText('Signal') as HTMLSelectElement;
    from = performance.now();
    fireEvent.change(select, { target: { value: select.options[select.options.length - 1].value } });
    const choosing = performance.now() - from;
    console.log(`400 LRUs: open ${opening.toFixed(0)} ms, choose a signal ${choosing.toFixed(0)} ms`);
    expect(screen.getByRole('heading', { name: 'Result' })).toBeTruthy();
    // Generous, as the runner is shared; the figures are those printed.
    expect(opening).toBeLessThan(2000);
    expect(choosing).toBeLessThan(1000);
  }, 60_000);
});
