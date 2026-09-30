/* TEMP: list candidate endpoint string literals in a bundle */
import fs from 'node:fs';
const file = process.argv[2];
const kw = new RegExp(process.argv[3] || 'my-|-my|assessment|subject|course|classroom|student', 'i');
const c = fs.readFileSync(file, 'utf8');
const set = new Set();
for (const m of c.matchAll(/"([a-z][a-z0-9]*(?:-[a-z0-9]+){1,6}(?:\/[a-z0-9-]+)*)"/g)) {
  if (kw.test(m[1])) set.add(m[1]);
}
console.log([...set].sort().join('\n'));
console.log('--- count', set.size);
