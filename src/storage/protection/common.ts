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

/** Who gave a right, where it was not the owner: a `revoke` of an administrator takes away what the owner gave, and nothing else. */
export const GRANTED = (owner: string) => `case when a.grantor = ${owner} then '' else ', granted by ' || pg_get_userbyid(a.grantor) end`;
