/* TEMP: rescan CampX async chunks with a broader filter + status accounting */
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
console.log('chunks in map:', ids.length);

const FILTER = /my-courses|learning|assess|scorm|lti-content|\bcourses\b|student-api|lms-|courseId/i;
const statusCount = {};
let done = 0, bytes = 0, matched = 0;
const q = [...ids];
const CONC = 25;

async function worker() {
  while (q.length) {
    const id = q.shift();
    try {
      const r = await axios.get(`${BASE}${id}.${map[id]}.js`, { timeout: 45000, responseType: 'text', validateStatus: () => true, headers: { Accept: '*/*' } });
      statusCount[r.status] = (statusCount[r.status] || 0) + 1;
      const t = typeof r.data === 'string' ? r.data : '';
      bytes += t.length;
      done++;
      if (r.status === 200 && FILTER.test(t)) {
        matched++;
        fs.writeFileSync(path.join(OUT, `chunk_${id}.js`), t);
        const hits = [...new Set([...t.matchAll(new RegExp(FILTER.source, 'gi'))].map(x => x[0]))].slice(0, 6).join(',');
        console.log('MATCH', id, t.length, 'hits:', hits);
      }
    } catch (e) { statusCount.err = (statusCount.err || 0) + 1; done++; }
    if (done % 400 === 0) console.log('progress', done);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
console.log('DONE', done, 'matched', matched, 'MB', (bytes / 1024 / 1024).toFixed(1), JSON.stringify(statusCount));
