/* TEMP: pull StudentMicrofrontend manifest + mfRoutes expose chunks, extract API contracts */
import fs from 'node:fs';

const BASE = 'https://mf.campx.in/student-microfrontend';
const man = await (await fetch(BASE + '/mf-manifest.json')).json();
fs.writeFileSync('scratch/_mf_smfe.json', JSON.stringify(man, null, 1));
console.log('name:', man.name, 'ver:', man.version);
console.log('exposes:');
for (const e of man.exposes || []) {
  const js = e.assets?.js || {};
  console.log('  -', e.name, '| sync:', (js.sync || []).join(', '), '| async count:', (js.async || []).length);
}

fs.mkdirSync('scratch/_smfe', { recursive: true });
const want = (man.exposes || []).filter(e => e.name === 'mfRoutes' || e.name.includes('learning'));
const dl = [];
for (const e of want) {
  const js = e.assets?.js || {};
  for (const f of [...(js.sync || []), ...(js.async || [])]) dl.push(f);
}
const uniq = [...new Set(dl)];
console.log('\ndownloading', uniq.length, 'files');
for (const f of uniq) {
  const local = 'scratch/_smfe/' + f.replace(/[\/\\]/g, '_');
  if (fs.existsSync(local)) continue;
  const r = await fetch(BASE + '/' + f);
  if (r.ok) fs.writeFileSync(local, Buffer.from(await r.arrayBuffer()));
  else console.log('MISS', f, r.status);
}
console.log('done');
