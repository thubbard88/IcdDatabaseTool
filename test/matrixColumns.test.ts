import { describe, expect, it } from 'vitest';
import { columnInView } from '../src/webview/components/routing/MatrixGrid';

/* Issue #250: a column that is brought into view must not leave another one half under the pinned names. */

const COLUMN = 132;

describe('scrolling the matrix sideways to a column', () => {
  it('ends at the edge of a column, with the chosen one whole, for every width and start', () => {
    for (let room = COLUMN; room < 900; room += 7) for (const now of [0, 48, 132, 500, 1320]) for (let column = 0; column < 12; column++) {
      const to = columnInView(column, now, room);
      expect(to, `${column} from ${now} in ${room}`).toBeLessThanOrEqual(column * COLUMN);
      expect(to + room).toBeGreaterThanOrEqual((column + 1) * COLUMN);
      if (to !== now) expect(to % COLUMN).toBe(0);
    }
  });
  it('leaves a column that is seen whole where it is, and moves no further than it has to', () => {
    // The sample at 1500 px, with the panel open: EICAS is the fourth, and 480 px do not hold four.
    expect(columnInView(3, 0, 480)).toBe(COLUMN);
    expect(columnInView(3, 0, 528)).toBe(0);
    expect(columnInView(3, 48, 480)).toBe(48);
    expect(columnInView(1, 500, 480)).toBe(COLUMN);
  });
  it('goes by the width that the columns have', () => {
    expect(columnInView(9, 0, 400, 64)).toBe(4 * 64);
    expect(columnInView(5, 0, 400, 64)).toBe(0);
  });
  it('shows the start of a column that is wider than the room', () => expect(columnInView(3, 0, 100)).toBe(3 * COLUMN));
});
