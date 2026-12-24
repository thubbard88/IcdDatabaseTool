import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Shell } from '../../src/webview/App';
import { FindingsPanel } from '../../src/webview/components/guided/ReviewParts';
import { navigate } from '../../src/webview/lib/router';
import { ProjectProvider } from '../../src/webview/model/store';
import { threeAdcs, view } from './fixtures';

/* Several LRUs that send one definition on one bus give lines with the same words. Each is still a line of its own. */

const errors: string[] = [];
beforeEach(() => { errors.length = 0; vi.spyOn(console, 'error').mockImplementation((...x: unknown[]) => { errors.push(x.map(String).join(' ')); }); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const twice = () => errors.filter((x) => x.includes('same key'));

for (const at of ['philosophy', 'checks'] as const) {
  it(`has no two lines with one key on ${at}`, () => {
    act(() => navigate(at));
    render(<ProjectProvider initial={view(threeAdcs({ shared: true }).d)}><Shell /></ProjectProvider>);
    expect(twice()).toEqual([]);
  });
}
it('has no two lines with one key in a review', () => {
  const same = { item: 'AirData_Status on CAN-A', text: 'There is no delay to judge.', where: 'timing' as const };
  render(<FindingsPanel review={{ added: [], resolved: [], existing: 0, unassessed: [same, same] } as never} onAccept={() => {}} onStep={() => {}} />);
  expect(screen.getAllByText(/There is no delay to judge/)).toHaveLength(2);
  expect(twice()).toEqual([]);
});
