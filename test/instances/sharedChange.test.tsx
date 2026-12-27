import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { withDesign } from '../../src/core/stored/records';
import { useSharedChange } from '../../src/webview/components/guided/SharedChange';
import { copy, threeAdcs } from './fixtures';
import { projectOf } from './project';

/* What the review of every workflow says about a draft that changes a definition. */

afterEach(cleanup);
const faster = (released: boolean) => {
  const { d } = threeAdcs({ released });
  const next = copy(d);
  next.definitions[0].revisions[0].encodings[0].frames[0].rateHz = 100;
  const p = projectOf(d);
  return renderHook(() => useSharedChange(p, withDesign(p, next))).result.current;
};

it('holds a draft back that would change a released definition', () => {
  expect(faster(true)).toEqual({ refused: 'AirData_Status 1.2 is released and cannot be changed. Make a new revision first.' });
});
it('shows how far a change of a working one reaches', () => {
  const x = faster(false)!;
  expect(x.refused).toBeUndefined();
  render(x.panel!);
  expect(screen.getByText('This changes 3 installations, 3 messages on a bus and 6 received messages.')).toBeTruthy();
});
