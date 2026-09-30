import fs from 'node:fs';
const s = fs.readFileSync('scratch/_smfe/static_js_async_73241.bcc544b0.js', 'utf8');
// full column defs + action cell of the subjects table
const i = s.indexOf('accessorKey');
console.log('=== subjects table columns ===');
console.log(s.slice(i, i + 3500));
