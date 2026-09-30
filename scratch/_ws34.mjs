import fs from 'node:fs';
const s = fs.readFileSync('scratch/_smfe/static_js_async_53951.2dfc073a.js', 'utf8');
const show = (label, idx, before = 250, span = 1300) => {
  if (idx < 0) { console.log('MISS:', label); return; }
  console.log('\n=== ' + label + ' ===\n' + s.slice(Math.max(0, idx - before), idx + span));
};
show('handouts', s.indexOf('handouts'), 350, 1600);
show('handouts#2', s.indexOf('handouts', s.indexOf('handouts') + 1), 200, 900);
show('completed-assignments usage', s.indexOf('completed-assignments'), 400, 600);
