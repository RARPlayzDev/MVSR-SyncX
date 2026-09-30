/* TEMP: inspect CampX remote app manifests */
import axios from 'axios';
import fs from 'node:fs';

const apps = process.argv.slice(2);
for (const a of apps) {
  try {
    const r = await axios.get(`https://mvsr.campx.in/${a}/mf-manifest.json`, { timeout: 20000, responseType: 'text', validateStatus: () => true });
    if (r.status !== 200) { console.log(a, 'status', r.status); continue; }
    const j = JSON.parse(r.data);
    fs.writeFileSync(`scratch/_mf_${a}.json`, r.data);
    console.log('=====', a, j.id, 'exposes:', (j.exposes || []).map(e => e.name).join(', '));
  } catch (e) { console.log('ERR', a, e.message); }
}
