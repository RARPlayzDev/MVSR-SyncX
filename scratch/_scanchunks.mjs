/* TEMP: scan CampX async chunks for the learning-management module */
import axios from 'axios';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://mvsr.campx.in/static/js/async/';
const OUT = path.join(process.cwd(), 'scratch', '_chunks');
fs.mkdirSync(OUT, { recursive: true });

const map = {};
for (const m of fs.readFileSync(path.join(process.cwd(), 'scratch', '_chunkmap.txt'), 'utf8').matchAll(/(\d+)\.([a-f0-9]{8})/g)) {
  map[m[1]] = m[2];
}
const ids = Object.keys(map);
console.log('chunks:', ids.length);

const FILTER = /learning-management|assessments|lgm|scorm|lti-content/i;
let done = 0, matched = 0, bytes = 0;
const q = [...ids];
const CONC = 25;

async function worker() {
  while (q.length) {
    const id = q.shift();
    try {
      const r = await axios.get(`${BASE}${id}.${map[id]}.js`, { timeout: 45000, responseType: 'text', validateStatus: () => true, headers: { Accept: '*/*' } });
      const t = typeof r.data === 'string' ? r.data : '';
      bytes += t.length;
      done++;
      if (r.status === 200 && FILTER.test(t)) {
        matched++;
        fs.writeFileSync(path.join(OUT, `chunk_${id}.js`), t);
        console.log('MATCH', id, t.length, t.match(FILTER)[0]);
      }
    } catch (e) { /* ignore */ }
    if (done % 200 === 0) console.log('progress', done, 'bytes', Math.round(bytes / 1024 / 1024), 'MB');
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
console.log('DONE fetched', done, 'matched', matched, 'total MB', (bytes / 1024 / 1024).toFixed(1));
