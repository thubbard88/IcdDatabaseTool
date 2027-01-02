/** The distances of the arrangement, in one place. */

/** The straight end of a line at a port, before it may turn. */
export const STUB = 12;
/** Between two lines beside each other. */
export const LANE = 10;
/** Between a line and a block. It is less than STUB, so that a line can turn at the end of its stub. */
export const CLEAR = 8;
/** Two lines that are nearer than this look like one line. */
export const SEP = 3;
/** Between two blocks under each other. */
export const ROW_GAP = 40;
/** The least between two columns. */
export const COLUMN_GAP = 40;
/** Beside a block that a person placed, the program leaves this much, for the lanes of the lines that pass. */
export const BESIDE_PLACED = 80;
/** No place or size may be larger than this. */
export const FARTHEST = 1e9;
/** The mark of a port of the parent block. */
export const PORT_WIDTH = 30;
export const PORT_HEIGHT = 14;

/** The height of a port of a block below its upper edge: the ports of one side are spread evenly. */
export const portOffset = (height: number, index: number, count: number): number => (height * (index + 1)) / (count + 1);
