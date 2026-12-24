// @vitest-environment node
import { afterAll, beforeAll, describe } from 'vitest';
import { setUpTables } from '../src/storage/postgresRepository';
import { postgresStorage, servers, type Server } from './postgresServer';
import { repositoryContract } from './repositoryContract';

describe.each(servers)('PostgreSQL, %s', (name, start) => {
  let server: Server;
  beforeAll(async () => {
    server = await start();
    const c = await server.connect();
    await setUpTables(c);
    c.close();
  }, 60_000);
  afterAll(() => server?.stop());
  repositoryContract(`PostgresRepository on ${name}`, () => postgresStorage(server));
});
