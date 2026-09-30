/* TEMP: find dataKey mapping in mfRoutes expose */
import fs from 'node:fs';

const files = fs.readdirSync('scratch/_smfe');
const hits = [];
for (const f of files) {
  const s = fs.readFileSync('scratch/_smfe/' + f, 'utf8');
  if (s.includes('learningManagement')) hits.push([f, s]);
}
console.log('files with learningManagement:', hits.map(h => h[0]));

for (const [f, s] of hits) {
  console.log('\n########', f, s.length);
  let i = 0;
  for (const m of s.matchAll(/learningManagement/g)) {
    if (i++ >= 8) break;
    console.log('  …' + s.slice(Math.max(0, m.index - 350), m.index + 450).replace(/\s+/g, ' ') + '…');
  }
}
