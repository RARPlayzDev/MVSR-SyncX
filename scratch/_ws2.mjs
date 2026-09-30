/* TEMP: download + grep the UmsWeb student-workspace expose chunks */
import fs from 'node:fs';
import path from 'node:path';

const mf = JSON.parse(fs.readFileSync('scratch/_mf_ums.json', 'utf8'));
const sw = (mf.exposes || []).find(e => e.name === 'student-workspace');
if (!sw) throw new Error('student-workspace expose not found');
const files = new Set();
const collect = a => (Array.isArray(a) ? a.forEach(collect) : typeof a === 'string' && a.endsWith('.js') && files.add(a));
collect(sw.assets?.js?.sync); collect(sw.assets?.js?.async);
// mfRoutes expose often carries the route table too
const mr = (mf.exposes || []).find(e => e.name === 'mfRoutes');
collect(mr?.assets?.js?.sync); collect(mr?.assets?.js?.async);
console.log('declared assets:', files.size);

for (const f of files) {
  const local = 'scratch/_mf_ums_' + path.basename(f);
  if (fs.existsSync(local)) { console.log('have', path.basename(f)); continue; }
  const url = `https://mvsr.campx.in/ums/${f.replace(/^\.\//, '')}`;
  const r = await fetch(url);
  if (!r.ok) { console.log('MISS', url, r.status); continue; }
  fs.writeFileSync(local, Buffer.from(await r.arrayBuffer()));
  console.log('got ', path.basename(f), fs.statSync(local).size, 'bytes');
}

// grep every ums chunk for the workspace API calls
const kw = /learning-management|\/assignments|assignment-submission|uploadUrl["']?\s*[:=]|submit-attachment|classroomId|\/courses\?|student-api\//i;
const hits = {};
for (const f of fs.readdirSync('scratch')) {
  if (!/^_mf_ums_.*\.js$/.test(f)) continue;
  const s = fs.readFileSync(path.join('scratch', f), 'utf8');
  const m = s.match(new RegExp(kw.source, 'gi'));
  if (m) hits[f] = m.length;
}
console.log('\n=== chunk hits ==='); console.log(hits);

// print context snippets from the strongest candidates
for (const f of Object.keys(hits).sort((a, b) => hits[b] - hits[a]).slice(0, 6)) {
  const s = fs.readFileSync(path.join('scratch', f), 'utf8');
  console.log(`\n######## ${f} (${hits[f]} hits)`);
  let n = 0;
  for (const m of s.matchAll(new RegExp(kw.source, 'gi'))) {
    if (n++ >= 14) break;
    console.log('  …' + s.slice(Math.max(0, m.index - 180), m.index + 260).replace(/\s+/g, ' ') + '…');
  }
}
