/**
 * The order of keys in an object means nothing, but Git shows lines. So a
 * record is written with its keys in the order they have in its file, and a
 * program that puts them together in another order changes no line by that.
 */
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A software variable has no ID of its own: it goes by the value it is for (softwareFiles.ts). */
const idOf = (v: unknown) => (!isObj(v) ? undefined : typeof v.id === 'string' ? v.id
  : isObj(v.mapping) ? JSON.stringify([v.mapping.device, v.mapping.signalId, v.mapping.subscriptionId, v.mapping.frameId, v.mapping.port]) : undefined);

/** The value, with the keys in it as they come in `old`, and new ones where they are given: behind the key that they follow. */
export function likeStored(value: unknown, old: unknown): unknown {
  if (Array.isArray(value)) {
    if (!Array.isArray(old)) return value;
    const byId = new Map(old.flatMap((x: unknown) => { const id = idOf(x); return id === undefined ? [] : [[id, x] as const]; }));
    return value.map((x: unknown, i) => { const id = idOf(x); return likeStored(x, id === undefined ? old[i] : byId.get(id)); });
  }
  if (!isObj(value) || !isObj(old)) return value;
  const keys = Object.keys(old).filter((k) => Object.hasOwn(value, k));
  const had = new Set(keys);
  let before: string | undefined;
  for (const k of Object.keys(value)) {
    if (!had.has(k)) keys.splice(before === undefined ? 0 : keys.indexOf(before) + 1, 0, k);
    before = k;
  }
  return Object.fromEntries(keys.map((k) => [k, likeStored(value[k], old[k])]));
}

/** Whether two values say the same, whatever the order of their keys. */
export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(likeStored(a, b)) === JSON.stringify(b);

const FIRST = `id of tag name label state title messageId device port definition publisher output input bus subsystemId description example
  typeIds signalIds requirements role diagram ports sampling address priority rateHz jitterMs payloadBytes frames channels rateNote note
  unit value total perRow major reversed origin colLeft colRight tickNote startBit bitLength start len color signalId quantity detail raw scale offset layout fields code
  kind wiring x y w h low high min max nominal worst basis ref`.split(/\s+/);
const rank = new Map(FIRST.map((k, i) => [k, i]));
/**
 * The value with its keys in one order that depends on nothing but the keys: as people read a record, and the rest by
 * the alphabet. For a file that is new, so that two computers write the same one.
 */
export function inFixedOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inFixedOrder);
  if (!isObj(value)) return value;
  const at = (k: string) => rank.get(k) ?? FIRST.length;
  return Object.fromEntries(Object.keys(value).sort((a, b) => at(a) - at(b) || (a < b ? -1 : 1)).map((k) => [k, inFixedOrder(value[k])]));
}
