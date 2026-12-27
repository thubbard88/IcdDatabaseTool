/**
 * What the modules of the protection share (docs/design/governed-security.md). Each holds pieces of SQL as text, and runs nothing.
 * postgresProtection.ts puts them together, in one order.
 */

/** The database schema it is in. */
export const GOVERNED = 'icd_governed';

/** What a refusal is called within the functions. */
export const REFUSED = 'ICD01';

/** Functions that a later form makes anew start with the second. */
export type Verb = 'create' | 'create or replace';
