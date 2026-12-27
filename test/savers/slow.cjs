/**
 * Makes one saving program of severalWriters.test.ts as slow as a busy machine can be, at the steps where it matters who
 * comes first: before and after each step that takes a lock away, and before the signals are written. Loaded with --require.
 */
const fs = require('node:fs/promises');
const { basename } = require('node:path');

const wait = (ms) => new Promise((done) => setTimeout(done, Math.random() * ms));
for (const what of ['rename', 'rm', 'link']) {
  const real = fs[what];
  fs[what] = async (...of) => {
    const [first, second] = of.map((x) => (typeof x === 'string' ? basename(x) : ''));
    const lock = first.startsWith('.icd-lock');
    if (lock) await wait(25);
    else if (second === 'signals.json') await wait(75);
    const got = await real(...of);
    if (lock) await wait(25);
    return got;
  };
}
