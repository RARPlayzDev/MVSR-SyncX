/* TEMP: print a slice of a file */
import fs from 'node:fs';
const file = process.argv[2];
const start = Number(process.argv[3]);
const end = Number(process.argv[4]);
const c = fs.readFileSync(file, 'utf8');
console.log(c.slice(start, end));
