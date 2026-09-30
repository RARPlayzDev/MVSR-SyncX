/* TEMP: find apiPath interceptor + shared module 33519 */
import fs from 'node:fs';

// 1. shell: apiPath usage
const sh = fs.readFileSync('scratch/_shellA_41886.7f38f4e2.js', 'utf8');
let i = 0;
for (const m of sh.matchAll(/apiPath/g)) {
  if (i++ >= 6) break;
  console.log('## apiPath @', m.index, '…' + sh.slice(Math.max(0, m.index - 300), m.index + 400).replace(/\s+/g, ' ') + '…');
}

// 2. StudentMicrofrontend shared sync assets → find module 33519
const man = JSON.parse(fs.readFileSync('scratch/_mf_smfe.json', 'utf8'));
const shared = (man.shared || []).map(x => ({ name: x.name, js: (x.assets?.js?.sync || []) }));
console.log('\nshared entries:', shared.map(s => s.name + '[' + s.js.length + ']').join(', '));

fs.mkdirSync('scratch/_smfe_shared', { recursive: true });
const BASE = 'https://mf.campx.in/student-microfrontend';
for (const s of shared) {
  for (const f of s.js) {
    const local = 'scratch/_smfe_shared/' + f.replace(/[\/\\]/g, '_');
    if (!fs.existsSync(local)) {
      const r = await fetch(BASE + '/' + f);
      if (r.ok) fs.writeFileSync(local, Buffer.from(await r.arrayBuffer()));
    }
    const c = fs.readFileSync(local, 'utf8');
    const m = c.match(/33519\s*:\s*(?:function|\()/);
    if (m) {
      console.log('\n== 33519 found in', f, '(shared:', s.name + ')');
      console.log(c.slice(m.index, m.index + 4000).replace(/\s+/g, ' '));
      process.exit(0);
    }
  }
}
console.log('33519 not in shared sync assets');
