// Makes of the benchmark of the folder it runs in one for files and calculations only, with both ways of saving together.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
let s = fs.readFileSync('scripts/benchmark.ts', 'utf8');
const cut = (from, to, by) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0) throw new Error(from); s = s.slice(0, a) + by + s.slice(b); };
const old = `
async function pausing(name: string, open: () => ProjectRepository, rounds: number, k: number): Promise<void> {
  const times: number[] = []; let overtaken = 0;
  const all = await Promise.all(Array.from({ length: 4 }, async () => { const r = open(); const { project: p, revision } = (await r.load())!; return { r, p, revision }; }));
  const began = performance.now();
  const one = async (e: (typeof all)[number], who: number, i: number) => {
    const start = performance.now();
    for (;;) {
      try { const edited = describe(e.p, 200 + who * 20 + i, \`Pausing \${k} \${rounds} \${who}, \${i}\`); e.revision = await e.r.save(edited, e.revision); e.p = edited; break; }
      catch (x) { if (!(x instanceof ConflictError)) throw x; overtaken += 1; ({ project: e.p, revision: e.revision } = x.stored!); }
    }
    times.push(performance.now() - start);
  };
  if (rounds > 1) for (let i = 0; i < rounds; i++) await Promise.all(all.map((e, who) => one(e, who, i)));
  else await Promise.all(all.map(async (e, who) => { for (let i = 0; i < 5; i++) await one(e, who, i); }));
  record(rounds > 1 ? \`\${name}: 4 save at the same moment\` : \`\${name}: 4 save without a pause\`, times);
  console.log('  overtaken ' + overtaken + ', all 20 in ' + ms(performance.now() - began));
}
`;
s = s.replace('const ms = (t: number)', old + 'const ms = (t: number)');
cut("  const server = await (hasReal", "  try {", '');
cut("    const c = await server.connect();", "    const folder = ()", '');
cut("    const db = ()", "    await storage('Folder'", '');
cut("    await together('Folder', folder);", "    const files = ", "    for (let k = 0; k < 2; k++) { await pausing('Folder', folder, 5, k); await pausing('Folder', folder, 1, k); }\n");
s = s.replace('    await server.stop();\n', '').replace(/^.*(postgresServer|postgresRepository'|setUpTables|extension\/pictures|extension\/session).*$/gm, (l) => (l.includes('storage/postgresRepository') || l.includes('postgresServer') || l.includes('extension/') ? '' : l));
if (s.includes('async function opening')) cut('/** What people wait for', s.includes('/** Each saves its own') ? '/** Each saves its own' : '/**\n * All press Save', '');
fs.mkdirSync('build', { recursive: true });
fs.writeFileSync('scripts/zz.ts', s);
execFileSync('node_modules/.bin/esbuild', ['scripts/zz.ts', '--bundle', '--platform=node', '--format=cjs', '--packages=external', '--log-level=warning', '--outfile=build/zz.cjs'], { stdio: 'inherit' });
fs.rmSync('scripts/zz.ts');
execFileSync('node', ['--expose-gc', 'build/zz.cjs', ...process.argv.slice(2)], { stdio: 'inherit' });
