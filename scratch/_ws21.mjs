/* TEMP: full assignment submission contract from 53951 + API lists from other sync chunks */
import fs from 'node:fs';

const f1 = 'scratch/_smfe/static_js_async_53951.2dfc073a.js';
const s = fs.readFileSync(f1, 'utf8');

// 1. all API-ish calls in 53951
console.log('=== API calls in 53951 ===');
const apiRe = /\.(?:get|post|put|delete|patch)\(\s*(?:`|["'])([^"'`]{2,200})["'`]/g;
const seen = new Set();
for (const m of s.matchAll(apiRe)) if (!seen.has(m[1])) { seen.add(m[1]); console.log(' ', m[1]); }

// 2. window around upload-submission-file (the FormData fn)
for (const key of ['upload-submission-file', 'delete-submission']) {
  const i = s.indexOf(key);
  if (i < 0) { console.log('MISS', key); continue; }
  console.log('\n=== window:', key, '===');
  console.log(s.slice(Math.max(0, i - 600), i + 1800).replace(/\s+/g, ' '));
}

// 3. window around student-assignments POST body (submit) — find `.post("/student-assignments"` exact
for (const re of [/\.post\(\s*["']\/student-assignments["']/g, /axios\.post\(\s*["']\/student-assignments["']/g]) {
  for (const m of s.matchAll(re)) {
    console.log('\n=== submit POST ===');
    console.log(s.slice(Math.max(0, m.index - 500), m.index + 1200).replace(/\s+/g, ' '));
  }
}
