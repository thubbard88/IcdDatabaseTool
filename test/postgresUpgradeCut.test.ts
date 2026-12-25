// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setUpTables, tablesReady, type Connection } from '../src/storage/postgresRepository';
import { SCHEMA, STEPS } from '../src/storage/postgresTables';
import { servers, type Server } from './postgresServer';

/** An upgrade of the tables that is cut off leaves them as they were, and can be run again (#191). */
describe.each(servers)('bringing the tables up to date, on %s', (_name, start) => {
  let server: Server;
  beforeAll(async () => {
    server = await start();
    const c = await server.connect();
    await c.query(STEPS[0]);
    await c.query(`insert into ${SCHEMA}.projects (name, format) values ('p', 1)`);
    c.close();
  }, 60_000);
  afterAll(() => server?.stop());

  const tables = () => server.sql(`select table_name from information_schema.tables where table_schema = '${SCHEMA}' order by 1`);
  const projects = () => server.sql(`select name, format from ${SCHEMA}.projects`);

  it.each(STEPS.slice(1).map((_step, i) => i + 1))('keeps nothing when it is cut off after step %i, and the next try does it all', async (cut) => {
    const [was, held] = [await tables(), await projects()];
    const real = await server.connect();
    let done = false;
    const failing: Connection = {
      close: real.close,
      get lost() { return real.lost; },
      query: async (sql, values) => {
        const result = await real.query(sql, values);
        // The step has run on the server, and the program hears of a fault in place of the answer.
        if (sql === STEPS[cut]) { done = true; throw new Error('cut off'); }
        return result;
      },
    };
    await expect(setUpTables(failing)).rejects.toThrow('cut off');
    expect(done).toBe(true);
    real.close();
    expect(await tables()).toEqual(was);
    expect(await projects()).toEqual(held);
    const c = await server.connect();
    expect(await tablesReady(c)).toBe(false);
    c.close();
  });

  it('is done by the next try', async () => {
    const c = await server.connect();
    await setUpTables(c);
    expect(await tablesReady(c)).toBe(true);
    expect(await projects()).toEqual([{ name: 'p', format: 1 }]);
    c.close();
  });
});
