/* TEMP: find the route table (UmsWeb entry + root shell) → snippets */
import fs from 'node:fs';
import path from 'node:path';

const mf = JSON.parse(fs.readFileSync('scratch/_mf_ums.json', 'utf8'));
console.log('manifest keys:', Object.keys(mf).join(', '));
console.log('entry:', JSON.stringify(mf.entry), '| name:', mf.name);
console.log('root assets:', JSON.stringify(mf.assets || null).slice(0, 400));
console.log('shared keys:', (mf.shared || []).length);

const want = new Set();
if (mf.entry) want.add(mf.entry.replace(/^\.\//, ''));
// root-level asset lists (some manifests put them in mf.assets.js.sync)
const collect = a => (Array.isArray(a) ? a.forEach(collect) : typeof a === 'string' && a.endsWith('.js') && want.add(a.replace(/^\.\//, '')));
collect(mf.assets?.js?.sync); collect(mf.assets?.js?.async);

const fetched = [];
for (const f of want) {
  const local = 'scratch/_mf_ums_ENTRY_' + path.basename(f);
  if (!fs.existsSync(local)) {
    const r = await fetch(`https://mvsr.campx.in/ums/${f}`);
    if (!r.ok) { console.log('MISS', f, r.status); continue; }
    fs.writeFileSync(local, Buffer.from(await r.arrayBuffer()));
  }
  fetched.push(local);
  console.log('entry asset:', f, '→', fs.statSync(local).size, 'bytes');
}

// root shell scripts of mvsr.campx.in
for (const s of ['/static/js/62509.4a2e7579.js', '/static/js/42692.dfd0099d.js', '/static/js/37458.4750278f.js', '/static/js/index.2618c372.js']) {
  const local = 'scratch/_shell_' + path.basename(s);
  if (!fs.existsSync(local)) {
    const r = await fetch('https://mvsr.campx.in' + s);
    if (r.ok) fs.writeFileSync(local, Buffer.from(await r.arrayBuffer()));
  }
  if (fs.existsSync(local)) fetched.push(local);
}

// grep candidates for the route table
const files = [...fetched, ...fs.readdirSync('scratch').filter(f => /^_mf_ums_.*\.js$/.test(f)).map(f => 'scratch/' + f)];
console.log('\n=== learning-management literal scan ===');
for (const f of files) {
  let s; try { s = fs.readFileSync(f, 'utf8'); } catch { continue; }
  if (!/learning-management/.test(s)) continue;
  console.log('\n##', f, s.length);
  let i = 0;
  for (const m of s.matchAll(/learning-management/g)) {
    if (i++ >= 6) break;
    console.log('   …' + s.slice(Math.max(0, m.index - 260), m.index + 520).replace(/\s+/g, ' ') + '…');
  }
}
