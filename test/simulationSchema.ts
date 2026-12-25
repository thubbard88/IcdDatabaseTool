import schema from '../docs/simulation.schema.json';

/** As much of JSON Schema as docs/simulation.schema.json and docs/connections.schema.json use. A word that is not known here is an error, so nothing in the schema goes unchecked. */

type Schema = Record<string, unknown>;
export const SCHEMA: Schema = schema;
const NOTES = ['$schema', '$defs', 'title', 'description'];
const TYPES: Record<string, (v: unknown) => boolean> = {
  object: (v) => typeof v === 'object' && v !== null && !Array.isArray(v), array: Array.isArray, string: (v) => typeof v === 'string', number: (v) => typeof v === 'number', integer: (v) => Number.isInteger(v), boolean: (v) => typeof v === 'boolean', null: (v) => v === null,
};

/** Everything that is wrong with a value. A property that the schema does not name is wrong too, although the schema allows it: the export must not write what nobody described. */
export function faults(v: unknown, s: Schema = SCHEMA, at = '$', root: Schema = s): string[] {
  const no = (ok: boolean, text: string) => (ok ? [] : [`${at}: ${text}`]);
  return Object.entries(s).flatMap(([word, x]): string[] => {
    if (NOTES.includes(word)) return [];
    switch (word) {
      case '$ref': return faults(v, (root.$defs as Record<string, Schema>)[(x as string).replace('#/$defs/', '')], at, root);
      case 'type': return no([x].flat().some((t) => TYPES[t as string](v)), `is not ${String(x)}`);
      case 'const': return no(v === x, `is not ${String(x)}`);
      case 'enum': return no((x as unknown[]).includes(v), `is not one of ${String(x)}`);
      case 'anyOf': { const all = (x as Schema[]).map((y) => faults(v, y, at, root)); return all.some((y) => !y.length) ? [] : all.sort((a, b) => a.length - b.length)[0]; }
      case 'required': return TYPES.object(v) ? (x as string[]).filter((k) => !Object.hasOwn(v as object, k)).map((k) => `${at}: has no ${k}`) : [];
      case 'properties': return TYPES.object(v) ? Object.entries(v as object).flatMap(([k, y]) => (Object.hasOwn(x as object, k) ? faults(y, (x as Record<string, Schema>)[k], `${at}.${k}`, root) : [`${at}: ${k} is not in the schema`])) : [];
      case 'items': return Array.isArray(v) ? v.flatMap((y, i) => faults(y, x as Schema, `${at}[${i}]`, root)) : [];
      case 'minItems': return no(!Array.isArray(v) || v.length >= (x as number), 'has too few');
      case 'minLength': return no(typeof v !== 'string' || v.length >= (x as number), 'is empty');
      case 'pattern': return no(typeof v !== 'string' || new RegExp(x as string).test(v), `does not match ${String(x)}`);
      case 'minimum': return no(typeof v !== 'number' || v >= (x as number), `is below ${String(x)}`);
      case 'exclusiveMinimum': return no(typeof v !== 'number' || v > (x as number), `is not above ${String(x)}`);
      default: throw new Error(`The schema uses ${word}, which this test does not know.`);
    }
  });
}
