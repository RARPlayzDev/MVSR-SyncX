import fs from 'fs';

const files = fs.readdirSync('mvsr-sync-campx/scratch');
const res = new Set();
for (const f of files) {
  if (!f.endsWith('.js')) continue;
  try {
    const content = fs.readFileSync('mvsr-sync-campx/scratch/' + f, 'utf8');
    const matches = content.matchAll(/["'`](\/?[a-zA-Z0-9_\-\/]+(?:student|academic-calendar|exam|internal|assignment|holiday|calendar|event)[a-zA-Z0-9_\-\/]*)["'`]/g);
    for (const m of matches) {
      const s = m[1];
      if (s.length > 5 && s.includes('/') && !s.includes('node_modules') && !s.startsWith('http')) {
        res.add(s);
      }
    }
  } catch (e) {}
}

const list = Array.from(res).sort();
console.log('--- STUDENT API ENDPOINTS ---');
console.log(list.filter(u => u.includes('student')).join('\n'));
console.log('\n--- CALENDAR / HOLIDAY ENDPOINTS ---');
console.log(list.filter(u => u.includes('calendar') || u.includes('holiday')).join('\n'));
console.log('\n--- EXAM ENDPOINTS ---');
console.log(list.filter(u => u.includes('exam')).join('\n'));
