import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptDesign } from '../../src/core/stored/records';
import { reviseFrom } from '../../src/core/instances/revisions';
import type { HardwareContent, InstanceDesign } from '../../src/core/instances/types';
import type { Project } from '../../src/core/model/types';
import { UpgradeReview } from '../../src/webview/components/instances/UpgradeReview';
import { newUpgrade, planOf, reviewUpgrade, upgradeProblems, type UpgradeDraft } from '../../src/webview/lib/upgradeLrus';
import { useInstances } from '../../src/webview/model/instances';
import { ProjectProvider, useProject } from '../../src/webview/model/store';
import { copy, done } from './fixtures';
import { NARROW, OUT, sharedHardware, VALID, WIDE } from './hardwareFixture';
import { projectOf } from './project';

/* Issue 408: the review of an upgrade to a revision with other hardware. */

let store: ReturnType<typeof useProject>;
let said = '';
function Screen({ owner, to }: { owner: string; to: string }) {
  store = useProject();
  return <UpgradeReview view={useInstances()} interfaceId={owner} to={to} onDone={(x) => { said = x; }} onCancel={() => {}} />;
}
/** The shared hardware released, and a next revision of its description with another. */
function next(change: (h: HardwareContent) => void, prepare: (d: InstanceDesign) => void = () => {}) {
  const s = sharedHardware({ released: true });
  prepare(s.d);
  const d = done(reviseFrom(s.d, s.d.interfaces[0].revisions[0].id, '2.0', s.newId));
  const revision = d.interfaces[0].revisions.at(-1)!;
  revision.hardware = copy(revision.hardware!);
  change(revision.hardware);
  return { p: projectOf(d), owner: d.interfaces[0].id, to: revision.id, adcs: s.adcs };
}
function open(...x: Parameters<typeof next>) {
  const s = next(...x);
  render(<ProjectProvider initial={s.p}><Screen owner={s.owner} to={s.to} /></ProjectProvider>);
  return s;
}
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const of = (name: string) => within(screen.getByRole('region', { name }));
beforeEach(() => { said = ''; Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const stronger = (h: HardwareContent) => { h.discretes![0].modes[0].rows[1][1] = '200 mA'; };
const own = (d: InstanceDesign) => { d.discreteLinks[0].sourceUse!.own = [{ field: 'Maximum current', value: '150 mA', reason: 'Stronger card' }]; };

describe('the review', () => {
  it('has the values that change once for LRUs with the same change, and what one keeps', () => {
    open(stronger, own);
    for (const x of ['ADC-L', 'ADC-C', 'ADC-R']) tick(x);
    expect(of('ADC-C and ADC-R').getByText('Valid output, Maximum current: 100 mA becomes 200 mA.')).toBeTruthy();
    expect(of('ADC-L').getByText('[ADC 0 VALID], Maximum current: 150 mA stays, as it is set here. Reason: Stronger card. The description said 100 mA, and says 200 mA now.')).toBeTruthy();
    // There is nothing to choose, so nothing is said of choices.
    expect(screen.getByText(/values set here stay\. LRUs that are not ticked/)).toBeTruthy();
  });

  it('begins with the hardware, names who is at the other end and whether it still fits, and leaves out what does not change (review point 11)', () => {
    const closed = (v: string) => (h: HardwareContent) => { h.discretes![0].modes[0].rows.push(['Voltage when closed', v]); };
    open((h) => { closed('1 V')(h); stronger(h); });
    const row = (name: string) => screen.getByRole('checkbox', { name }).closest('tr')!;
    expect(row('ADC-C').textContent).toContain('FCC-1');
    tick('ADC-L'); tick('ADC-C');
    const changes = screen.getByRole('region', { name: 'Changes from 1.2 to 2.0' });
    expect(within(changes).getAllByRole('heading', { level: 5 }).map((x) => x.textContent)).toEqual(['Hardware: 2']);
    const ends = within(of('ADC-L and ADC-C').getByRole('list', { name: 'The other end at ADC-L and ADC-C' })).getAllByRole('listitem').map((x) => x.textContent);
    expect(ends).toEqual([
      '[ADC 1 VALID] of ADC-C goes to FCC-1. It is not known whether it fits. Not stated: "Reads open above" of FCC-1. Maximum current is not compared with the other end.',
      '[ADC 0 VALID] of ADC-L goes to FCC-1. It fits. ADC-L gives 1 V when closed, and FCC-1 reads ground below 1.5 V. Maximum current is not compared with the other end.',
    ]);
    expect(screen.queryByText(/: no change$/)).toBeNull();
    expect(screen.queryByText(/0 paths/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Installed LRUs touched' })).toBeNull();
  });

  it('does not call an error new that was there before (review point 22)', async () => {
    open(stronger);
    tick('ADC-L');
    const before = await screen.findByRole('heading', { name: 'Were there before, and read differently now' });
    expect(before.parentElement!.textContent).toContain('Altitude_Analog is not an output of ADC-500 air data 2.0');
    expect(screen.getByRole('heading', { name: 'New after this' }).parentElement!.textContent).not.toContain('is not an output of');
    expect(screen.getByText(/^\d+ findings were there before and are not changed by this\.$/)).toBeTruthy();
    // The count beside the button is of what is new.
    expect(screen.queryByText(/errors? open after this|new errors?/)).toBeNull();
  });

  it('says that a level no longer fits, with its values once', () => {
    open((h) => { h.discretes![0].modes[0].rows.push(['Voltage when closed', '1.8 V']); }, (d) => { (d.interfaces[0].revisions[0].hardware!.discretes![0].modes[0].rows).push(['Voltage when closed', '1 V']); });
    tick('ADC-L');
    expect(of('ADC-L').getByRole('list', { name: 'The other end at ADC-L' }).textContent).toBe('[ADC 0 VALID] of ADC-L goes to FCC-1. It no longer fits.');
    expect(of('ADC-L').getByRole('list', { name: 'No longer fits at ADC-L' }).textContent).toContain('1.8 V');
  });

  it('says what of the harness and of the levels no longer fits, at the LRU that it is of', () => {
    open((h) => { delete h.connectors![0].pins[2]; h.discretes![0].modes[0].rows.push(['Voltage when closed', '1.8 V']); });
    tick('ADC-L');
    const items = within(of('ADC-L').getByRole('list', { name: 'No longer fits at ADC-L' })).getAllByRole('listitem').map((x) => x.textContent!);
    expect(items).toContain('Contact 2 of J1 at ADC-L (CAN_L) is gone in ADC-500 air data 2.0. The harness is not changed.');
    expect(items.some((x) => ['FCC-1', '1.8 V', '1.5 V'].every((y) => x.includes(y)))).toBe(true);
  });

  it('waits for what has to be chosen, with nothing chosen before, and then is one edit', async () => {
    const { p, to } = open((h) => { h.analog![0].modes = h.analog![0].modes.filter((m) => m.id !== WIDE); stronger(h); });
    tick('ADC-L');
    const pick = () => of('ADC-L').getByRole<HTMLSelectElement>('combobox', { name: /is in the mode 10 V, which Altitude output of ADC-500 air data 2\.0 does not have\./ });
    expect([pick().value, pick().required, pick().options[0].text]).toEqual(['', true, 'Choose one']);
    expect(screen.getByText('Choose this first')).toBeTruthy();
    expect(button('Upgrade 1 LRU').disabled).toBe(true);
    // The other changes are there to read already.
    expect(of('ADC-L').getByText('[ADC 0 VALID], Maximum current: 100 mA becomes 200 mA.')).toBeTruthy();
    fireEvent.change(pick(), { target: { value: NARROW } });
    expect(screen.queryByText('Choose this first')).toBeNull();
    await vi.waitFor(() => expect(button('Upgrade 1 LRU').disabled).toBe(false));
    fireEvent.click(button('Upgrade 1 LRU'));
    expect(said).toMatch(/^ADC-L is now on ADC-500 air data 2\.0\./);
    expect(store.project.devices.filter((x) => x.interfaceRevision === to).map((x) => x.id)).toEqual(['ADC-L']);
    expect(keptDesign(store.project).realizations.find((r) => r.id === 'ICD-PHY-0710')!.channels![0].source.use).toEqual({ of: OUT, mode: NARROW });
    act(() => store.undo());
    expect(store.project).toBe(p);
  });

  it('takes back a value that the description now says too', async () => {
    open((h) => { h.discretes![0].modes[0].rows[1][1] = '150 mA'; }, own);
    tick('ADC-L');
    const pick = of('ADC-L').getByRole<HTMLSelectElement>('combobox', { name: /sets its own "Maximum current", 150 mA, and .* says the same\./ });
    expect([pick.required, pick.options[0].text]).toEqual([false, 'Keep it, set here']);
    fireEvent.change(pick, { target: { value: 'off' } });
    await vi.waitFor(() => expect(button('Upgrade 1 LRU').disabled).toBe(false));
    fireEvent.click(button('Upgrade 1 LRU'));
    expect(store.project.discreteLinks[0].sourceUse!.own).toBeUndefined();
  });
});

describe('Change message step by step', () => {
  /** The message goes to a revision whose description, made by hand, has lost a discrete output. */
  function start(): { p: Project; draft: UpgradeDraft; adcs: string[] } {
    const s = next((h) => { const [x] = h.discretes!; Object.assign(x, { id: `${VALID}9`, name: 'New valid', modes: [{ ...x.modes[0], id: `${VALID}9-M1` }], wires: [{ ...x.wires[0], id: `${VALID}9-W1` }] }); }, (x) => { x.definitions[0].revisions[0].state = 'released'; });
    const d = keptDesign(s.p);
    const first = newUpgrade(s.p, { definition: d.definitions[0].id });
    const frame = d.definitions[0].revisions.at(-1)!.encodings[0].frames[0].id;
    return { p: s.p, adcs: s.adcs, draft: { ...first, to: '', label: '9.0', typed: { [`${frame} rate`]: '20' }, ways: { [s.owner]: { to: s.to } }, on: [s.adcs[0]] } };
  }
  it('keeps the LRU among those that move while a choice is open, says what is open at its step, and goes on once it is made', () => {
    const { p, draft, adcs } = start();
    const plan = planOf(p, draft);
    expect(plan.moved).toEqual([adcs[0]]);
    const open = plan.choices.filter((c) => c.required);
    expect(open).toHaveLength(1);
    expect(upgradeProblems(draft, plan)[3].map((x) => x.text)).toEqual([`${open[0].text} Choose what becomes of it.`]);
    expect(reviewUpgrade(p, draft).candidate).toBe(p);
    const settled = { ...draft, picks: { [open[0].key]: `${VALID}9` } };
    expect(upgradeProblems(settled, planOf(p, settled))[3]).toEqual([]);
    expect(reviewUpgrade(p, settled).blocking).toEqual([]);
  });
});
