import { conversion, sameUnit } from '../units';
import { IN_ITS_UNIT, sheetOf } from './columns';
import type { Rec } from './planner';

/** Whether both are known and are not the same unit. The number of bits is no figure in any unit. */
function otherUnit(said: string, unit: string): boolean {
  if (/^bits?$/i.test(said)) return !/^bits?$/i.test(unit);
  const c = conversion(said, unit);
  return 'problem' in c ? c.problem === 'unit-incompatible' : !sameUnit(said, unit);
}

/**
 * A row with its figures in the unit of its signal. One that the file has in another unit is not taken, as nothing is
 * converted, and one with that very unit after it is read.
 */
export function inUnit(r: Rec, unit: string | undefined): Rec {
  if (!unit) return r;
  const cells = new Map(r.cells);
  for (const c of sheetOf(r.sheet).columns) {
    const got = r.cells.get(c.key);
    if (!got || 'none' in got || !IN_ITS_UNIT.has(c.key)) continue;
    const figure = 'bad' in got ? got.figure : undefined;
    if (figure && sameUnit(figure.unit, unit) && (c.min === undefined || figure.n > c.min || (figure.n === c.min && !c.above))) cells.set(c.key, { value: figure.n, text: got.text });
    const said = r.headed?.get(c.key);
    if (said && otherUnit(said, unit)) cells.set(c.key, { bad: `its heading says ${said}, and the signal is in ${unit}`, text: got.text });
  }
  return { ...r, cells };
}
