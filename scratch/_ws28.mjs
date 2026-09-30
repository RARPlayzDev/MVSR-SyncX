import fs from 'node:fs';
const s = fs.readFileSync('scratch/_smfe/static_js_async_50817.81b3a450.js', 'utf8');
const i = s.indexOf('"/topic-resources"');
console.log('== topic-resources ==');
console.log(s.slice(Math.max(0, i - 700), i + 500).replace(/\s+/g, ' '));
const s2 = fs.readFileSync('scratch/_smfe/static_js_async_53951.2dfc073a.js', 'utf8');
const j = s2.indexOf('fileKey:');
console.log('\n== submit body usage ==');
console.log(s2.slice(Math.max(0, j - 500), j + 300).replace(/\s+/g, ' '));
