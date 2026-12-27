import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { toFiles } from '../src/storage/jsonFiles';
import { kept } from '../src/core/stored/records';
import { exampleProject } from '../src/webview/model/sample';

/** Writes the sample project as JSON files: npm run sample-data -- <folder> */
const target = process.argv[2];
if (!target) {
  console.error('Give the folder to write to: npm run sample-data -- <folder>');
  process.exit(1);
}
const folder = resolve(target);
if (existsSync(folder) && readdirSync(folder).some((f) => f.endsWith('.json'))) {
  console.error(`${folder} already holds JSON files. Nothing written.`);
  process.exit(1);
}
for (const [name, text] of Object.entries(toFiles(kept(exampleProject())))) {
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  writeFileSync(join(folder, name), text);
}
console.log(`Wrote the sample project to ${folder}`);
