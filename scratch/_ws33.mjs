import fs from 'node:fs';
const s = fs.readFileSync('scratch/_smfe/static_js_async_53951.2dfc073a.js', 'utf8');
const show = (label, idx, before = 200, span = 1400) => {
  if (idx < 0) { console.log('MISS:', label); return; }
  console.log('\n=== ' + label + ' ===\n' + s.slice(Math.max(0, idx - before), idx + span));
};
// 1. assignment card title — goToAssignment / card title usage in list
show('goToAssignment', s.indexOf('goToAssignment'), 1500, 800);
// 2. handouts fetch + response keys
show('handouts fetch', s.indexOf('/handouts'), 300, 1200);
// 3. what list rows use for title (e.g. assignment?.title)
for (const k of ['assignment?.title', 'assignment.title', '.assignment?.title', 'e.title', 'a.title']) {
  const i = s.indexOf(k);
  if (i >= 0) show('title ' + k, i, 350, 500);
}
// 4. recordings fetch (same module)
show('session-recordings', s.indexOf('session-recordings'), 250, 800);
