/** What Windows answers while another program, such as a virus scanner, a backup or a search index, has the file open. */
const IN_USE = ['EPERM', 'EACCES', 'EBUSY'];
const WAIT_MS = 2000;

/**
 * Does something with a file. On Windows a file that another program has open
 * cannot always be read, replaced or removed. Those programs are done in a
 * moment, so it is tried again for two seconds before it counts as failed.
 * Elsewhere these errors do not pass by waiting, and are thrown at once.
 */
export async function patiently<T>(work: () => Promise<T>, windows = process.platform === 'win32'): Promise<T> {
  const until = Date.now() + WAIT_MS;
  for (let pause = 5; ; pause = Math.min(pause * 2, 100)) {
    try {
      return await work();
    } catch (e) {
      if (!windows || !IN_USE.includes((e as NodeJS.ErrnoException).code ?? '') || Date.now() > until) throw e;
    }
    await new Promise((done) => setTimeout(done, pause));
  }
}
