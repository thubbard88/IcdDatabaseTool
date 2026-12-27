// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moveOverScript, protectionUpdateScript } from '../../src/storage/postgresMoveOver';
import { protectionForms, PROTECTION_FORMAT, protectionScript, protectionSteps } from '../../src/storage/postgresProtection';
import { setUpTables } from '../../src/storage/postgresRepository';
import { embedded, type Server } from '../postgresServer';
import { asText, catalogueOf } from './catalogue';

/**
 * What is installed in a database, to the letter, in the folder `installed`: the SQL of each form, the scripts around it, and what the
 * catalogs of the server say afterwards. Whoever changes any of it sees the difference in these files and has to explain it.
 *
 * A form that databases have is never changed (postgresProtection.ts), so its files are not either. For a new form, or for a change of the
 * scripts, write them anew with `npx vitest run test/governed/installed.test.ts -u`, and read what changed.
 */

const at = (file: string) => `./installed/${file}`;
const MOVE = { project: 'air', manager: 'mia', required: ['Systems', "Pilot's \\ view"], selfApproval: false, reason: 'As agreed' };
/** Each form with its number, and the text of it alone. */
const FORMS = Array.from({ length: PROTECTION_FORMAT }, (_, i) => [i + 1, i ? protectionSteps()[i - 1].sql : protectionForms(1)] as const);

describe('the SQL that is run', () => {
  it.each(FORMS)('is the recorded one in form %i', async (form, sql) => {
    await expect(sql).toMatchFileSnapshot(at(`form-${form}.sql`));
  });

  it('has the forms one after the other, and nothing between them', () => {
    expect(protectionForms()).toBe(FORMS.map(([, sql]) => sql).join('\n'));
    for (const [form] of FORMS) expect(protectionForms(form)).toBe(FORMS.slice(0, form).map(([, sql]) => sql).join('\n'));
    expect(protectionSteps().map((s) => s.from)).toEqual(FORMS.slice(1).map(([form]) => form - 1));
  });

  it.each([
    ['install', () => protectionScript()], ['govern', () => moveOverScript(MOVE)], ['govern-check', () => moveOverScript({ ...MOVE, selfApproval: true, check: true })],
    ['govern-update', () => protectionUpdateScript()], ['govern-update-check', () => protectionUpdateScript(true)],
  ] as const)('is the recorded one around the forms: %s', async (name, script) => {
    let sql = script();
    expect(script()).toBe(sql);
    // The forms are in files of their own. What is left out is there to the letter, once.
    for (const [form, text] of [...FORMS].reverse()) {
      const parts = sql.split(text);
      expect(parts.length).toBeLessThanOrEqual(2);
      sql = parts.join(`<<< form-${form}.sql >>>`);
    }
    await expect(sql).toMatchFileSnapshot(at(`${name}.sql`));
  });
});

/** What the protection holds and how it is guarded, with the sum that the server works out over all of it. */
const after = async (s: Server) => {
  const [{ format, shape }] = await s.sql('select format, shape from icd_governed.meta');
  return `The catalogs of the embedded engine after an installation. Its version changes with the package.\n\nform ${format}, shape ${shape}\n\n${asText(await catalogueOf(s))}`;
};

describe('the database after it', () => {
  const open: Server[] = [];
  const installed = async (...scripts: string[]) => {
    const s = await embedded();
    open.push(s);
    const c = await s.connect();
    try { await setUpTables(c); for (const sql of scripts) await c.query(sql); } finally { c.close(); }
    return s;
  };
  const only = (form: number) => `begin;\n${protectionForms(form)}\ncommit;`;
  let fresh: string[];
  beforeAll(async () => {
    fresh = [];
    for (const [form] of FORMS) fresh.push(await after(await installed(only(form))));
  }, 60_000);
  afterAll(async () => { for (const s of open) await s.stop(); });

  it.each(FORMS)('is the recorded one in form %i', async (form) => {
    await expect(fresh[form - 1]).toMatchFileSnapshot(at(`form-${form}.catalogue.txt`));
  });

  it('is the same after the script of an administrator, and the same each time', async () => {
    expect(await after(await installed(protectionScript()))).toBe(fresh.at(-1));
    expect(await after(await installed(only(PROTECTION_FORMAT)))).toBe(fresh.at(-1));
  }, 60_000);

  it.each(FORMS.slice(0, -1))('is the same after an upgrade from form %i as after a new installation', async (form) => {
    expect(await after(await installed(only(form), protectionUpdateScript()))).toBe(fresh.at(-1));
    // The one that only tries it leaves the database as it was.
    expect(await after(await installed(only(form), protectionUpdateScript(true)))).toBe(fresh[form - 1]);
  }, 60_000);
});
