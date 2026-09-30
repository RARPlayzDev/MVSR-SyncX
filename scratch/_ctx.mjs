/* TEMP: show context of a string in a bundle */
import fs from 'node:fs';
const file = process.argv[2];
const needle = process.argv[3];
const before = Number(process.argv[4] || 1200);
const after = Number(process.argv[5] || 1200);
const c = fs.readFileSync(file, 'utf8');
let i = -1, n = 0;
while ((i = c.indexOf(needle, i + 1)) !== -1 && n < 6) {
  n++;
  console.log('============ @' + i);
  console.log(c.slice(Math.max(0, i - before), i + after));
}
console.log('total occurrences:', n);
