/* TEMP: dump route paths + endpoint-ish strings from a remote app's mfRoutes expose */
import axios from 'axios';
import fs from 'node:fs';

const app = process.argv[2];
const j = JSON.parse(fs.readFileSync(`scratch/_mf_${app}.json`, 'utf8'));
const expose = (j.exposes || []).find(e => e.name === 'mfRoutes');
const files = [...(expose?.assets?.js?.sync || []), ...(expose?.assets?.js?.async || [])];
let all = '';
for (const f of files) {
  const r = await axios.get(`https://mvsr.campx.in/${app}/${f}`, { timeout: 60000, responseType: 'text', validateStatus: () => true });
  if (r.status === 200 && typeof r.data === 'string') { all += '\n' + r.data; fs.writeFileSync(`scratch/_mf_${app}_${f.split('/').pop()}`, r.data); }
}
const paths = new Set([...all.matchAll(/path:"([^"]{1,80})"/g)].map(m => m[1]));
console.log('=====', app, 'route paths:');
console.log([...paths].join('\n'));
const eps = new Set([...all.matchAll(/"(my-[a-z-]{3,60}|[a-z-]{3,60}-my|[a-z-]*(?:course|assess|subject|content)[a-z-]*)"/gi)].map(m => m[1]));
console.log('--- candidate endpoints:');
console.log([...eps].sort().join('\n'));
